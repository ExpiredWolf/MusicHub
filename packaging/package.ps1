param([switch]$SkipInstall)
$ErrorActionPreference = "Stop"
$pkg = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $pkg
$release = Join-Path $root "target\release"
$stageRoot = Join-Path $pkg ("stage\build-" + [guid]::NewGuid().ToString("N"))
$stage = Join-Path $stageRoot "app"
$stageLite = Join-Path $stageRoot "lite"
$cache = Join-Path $pkg "cache"
$nsis = Join-Path $pkg "nsis\nsis-3.10\Bin\makensis.exe"
$desktop = [Environment]::GetFolderPath("Desktop")

# Version comes from Cargo.toml (single source of truth). Display format is v x.x.xx.
$cargoToml = Get-Content -Raw -Encoding UTF8 (Join-Path $root "Cargo.toml")
if ($cargoToml -notmatch '(?m)^version\s*=\s*"(\d+)\.(\d+)\.(\d+)') { throw "Cannot parse package version from Cargo.toml" }
$verMajor = [int]$Matches[1]; $verMinor = [int]$Matches[2]; $verPatch = [int]$Matches[3]
$versionDisplay = "v{0}.{1}.{2:D2}" -f $verMajor, $verMinor, $verPatch
$versionPlain = "{0}.{1}.{2}" -f $verMajor, $verMinor, $verPatch
$version4 = "{0}.{1}.{2}.0" -f $verMajor, $verMinor, $verPatch
$portableOut = Join-Path $desktop ("MusicHub-独立运行版-{0}" -f $versionDisplay)
$installerOut = Join-Path $desktop ("MusicHub-Setup-{0}.exe" -f $versionDisplay)
$installerLiteOut = Join-Path $desktop ("MusicHub-Setup-{0}-Lite.exe" -f $versionDisplay)
# Installer filenames are replaced only after both new installers have built.
# Do not delete or overwrite an existing portable folder.
if (Test-Path -LiteralPath $portableOut) {
    $portableOut = Join-Path $desktop ("MusicHub-独立运行版-{0}-{1}" -f $versionDisplay, [guid]::NewGuid().ToString("N").Substring(0, 8))
}
$gccCmd = Get-Command gcc -ErrorAction SilentlyContinue
$gcc = if ($gccCmd) { $gccCmd.Source } elseif (Test-Path "C:\MinGW64\bin\gcc.exe") { "C:\MinGW64\bin\gcc.exe" } else { throw "gcc not found in PATH" }
$pyCmd = Get-Command python -ErrorAction SilentlyContinue
if ($env:PYTHON) { $python = $env:PYTHON } elseif ($pyCmd) { $python = $pyCmd.Source } else { throw "Python 3 not found in PATH (set PYTHON to override)" }
$icon = Join-Path $root "icons\icon.ico"
if (-not (Test-Path $icon)) { throw "Application icon not found: $icon" }

if (Get-Process -Name musichub -ErrorAction SilentlyContinue) { throw "Close MusicHub before packaging." }

$exe = Join-Path $release "musichub.exe"
$loader = Join-Path $release "WebView2Loader.dll"
if (-not (Test-Path $exe)) { throw "Release exe not found: $exe" }
if (-not (Test-Path $loader)) { throw "WebView2Loader.dll not found: $loader" }

# 1. Compatibility shim for ProcessPrng (Rust std imports it from bcryptprimitives.dll,
#    which only exists on Windows 10 1809+). Built freestanding (-nostdlib) so it only
#    depends on KERNEL32.dll and does not need the CRT.
New-Item -ItemType Directory -Force -Path $stageRoot | Out-Null
$shim = Join-Path $stageRoot "musichub_prng.dll"
& $gcc -shared -O2 -s -nostdlib "-Wl,-e,DllMain" -o $shim (Join-Path $pkg "prng_shim.c") -lkernel32
if ($LASTEXITCODE -ne 0) { throw "Failed to build prng shim" }

# 2. Stages
New-Item -ItemType Directory -Force -Path $stage | Out-Null
& $python (Join-Path $pkg "patch_prng.py") $exe (Join-Path $stage "MusicHub.exe")
if ($LASTEXITCODE -ne 0) { throw "Failed to patch import" }
Copy-Item $loader (Join-Path $stage "WebView2Loader.dll")
Copy-Item $shim (Join-Path $stage "musichub_prng.dll")
Copy-Item -LiteralPath (Join-Path $root "LICENSE") -Destination (Join-Path $stage "LICENSE.txt")
Copy-Item -LiteralPath (Join-Path $root "THIRD_PARTY_NOTICES.md") -Destination (Join-Path $stage "THIRD_PARTY_NOTICES.md")

# App-local Universal CRT (10.0.19041.789, downlevel-compatible official redistributable
# files: ucrtbase.dll + api-ms-win-crt-* forwarders). Required for Windows 8.1 systems
# without KB2999226 and for the MinGW-built binaries.
$ucrtSrc = Join-Path $pkg "redist\ucrt\x64"
if (-not (Test-Path (Join-Path $ucrtSrc "ucrtbase.dll"))) { throw "Vendored UCRT not found: $ucrtSrc" }
$ucrtFiles = Get-ChildItem $ucrtSrc -File | Where-Object { $_.Name -eq "ucrtbase.dll" -or $_.Name -like "api-ms-win-crt-*.dll" }
if ($ucrtFiles.Count -lt 16) { throw "Vendored UCRT is incomplete ($($ucrtFiles.Count) files)" }
$ucrtFiles | ForEach-Object { Copy-Item $_.FullName (Join-Path $stage $_.Name) -Force }

# WebView2 Runtime standalone installer (offline; installs Runtime 109 on Windows 8.1
# and the current Evergreen Runtime on Windows 10/11).
$wvInstaller = Join-Path $cache "MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
if (-not (Test-Path $wvInstaller)) {
    curl.exe -sL "https://go.microsoft.com/fwlink/?linkid=2124701" -o $wvInstaller
    if ($LASTEXITCODE -ne 0) { throw "Failed to download WebView2 Runtime installer" }
}
Copy-Item $wvInstaller (Join-Path $stage "MicrosoftEdgeWebView2RuntimeInstallerX64.exe")

# FFmpeg (static build) used to probe, transcode and verify downloaded audio.
# Cached locally at packaging\cache\ffmpeg.exe (gitignored); downloaded on demand.
$ffmpegCache = Join-Path $cache "ffmpeg.exe"
if (-not (Test-Path $ffmpegCache)) {
    $ffmpegZip = Join-Path $cache "ffmpeg-release-essentials.zip"
    if (-not (Test-Path $ffmpegZip)) {
        curl.exe -sL "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip" -o $ffmpegZip
        if ($LASTEXITCODE -ne 0) { throw "Failed to download FFmpeg" }
    }
    $ffExtract = Join-Path $cache "ffmpeg-extract"
    if (Test-Path $ffExtract) { Remove-Item -Recurse -Force $ffExtract }
    Expand-Archive -LiteralPath $ffmpegZip -DestinationPath $ffExtract -Force
    $found = Get-ChildItem -LiteralPath $ffExtract -Recurse -Filter "ffmpeg.exe" | Select-Object -First 1
    if (-not $found) { throw "ffmpeg.exe not found in FFmpeg archive" }
    Copy-Item -LiteralPath $found.FullName -Destination $ffmpegCache -Force
    Remove-Item -Recurse -Force $ffExtract
}
Copy-Item -LiteralPath $ffmpegCache -Destination (Join-Path $stage "ffmpeg.exe") -Force

# Launcher bat (ASCII content, Chinese file name)
$bat = @'
@echo off
setlocal
cd /d "%~dp0"
set "WV_KEY=HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
set "WV_KEY2=HKCU\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
reg query "%WV_KEY%" /v pv >nul 2>&1
if not errorlevel 1 goto run
reg query "%WV_KEY2%" /v pv >nul 2>&1
if not errorlevel 1 goto run
echo Installing Microsoft Edge WebView2 Runtime...
start /wait "" "%~dp0MicrosoftEdgeWebView2RuntimeInstallerX64.exe" /silent /install
reg query "%WV_KEY%" /v pv >nul 2>&1
if not errorlevel 1 goto run
reg query "%WV_KEY2%" /v pv >nul 2>&1
if not errorlevel 1 goto run
echo.
echo WebView2 Runtime installation failed. MusicHub requires Windows 8.1 x64 or later.
pause
exit /b 1
:run
start "" "%~dp0MusicHub.exe"
'@
Set-Content -LiteralPath (Join-Path $stage "启动 MusicHub.bat") -Value $bat -Encoding ASCII

$readme = @"
MusicHub $versionDisplay 独立运行版（Windows 8.1 x64 / Windows 10 x64 / Windows 11 x64）
====================================================================

本目录包含：
  MusicHub.exe                                主程序
  ffmpeg.exe                                  音频探测 / 兼容格式转换 / 校验工具（下载整理）
  WebView2Loader.dll                          WebView2 加载组件
  musichub_prng.dll                           Windows 8/8.1 随机数兼容组件
  api-ms-win-crt-*.dll / ucrtbase.dll         应用本地通用 C 运行库（UCRT 10.0.19041.789）
  MicrosoftEdgeWebView2RuntimeInstallerX64.exe  Microsoft Edge WebView2 Runtime 离线安装包
  启动 MusicHub.bat                            首次运行引导（缺少 WebView2 时自动安装）
  兼容性说明.txt                               Windows 8.1 兼容性验证说明

使用方法：
  1. 双击“启动 MusicHub.bat”即可自动检查并安装 WebView2 Runtime 后启动 MusicHub；
     如果系统已经安装 WebView2 Runtime，也可以直接双击 MusicHub.exe。
  2. 首次启动时程序会在当前用户开始菜单创建带 AppUserModelID 的 MusicHub 快捷方式，
     以便 Windows 媒体控制卡片正确显示 MusicHub 名称和图标。
  3. 账号会话与设置保存在 %APPDATA%\MusicHub 下，凭证使用 Windows DPAPI 加密。
  4. 默认下载目录：系统「音乐」文件夹下的 Music_Hub\Netease_Download、Music_Hub\QQ_Music_Download
     与 Music_Hub\MV_Download（MV 保存位置可在设置中单独修改）
     （网易云与 QQ 音乐目录安装时自动创建，MV 目录在保存设置或首次下载时创建；设置页点击下载目录文本框可直接选择文件夹，设置修改后自动保存；
       也可在设置页或已下载任务中点击「打开」/「打开文件夹」直接查看）。
  5. 设置页按「下载（音频 / 元数据 / 歌词 / 保存位置 / 下载记录 / 命名与编号 / 快捷设置）」与
     「播放与个性化（主题色 / 界面与显示）」以及「转换与修复」分层排列；主题色支持跟随系统 / 深色 / 浅色，
     设备预设位于「下载」页底部，提供普通 MP3 / 点读笔 / 步步高词典笔 / 默认（一键调整、不锁定、不改动保存位置与主题色）；
     显示语言默认跟随系统（按 Windows 显示语言自动选择简体中文 / 繁體中文 / English），渐显封面默认
     开启；设置项 (i) 提示为顶层浮层，点击其他区域、滚动、滚轮、触摸滑动、窗口缩放或按 Esc 均会隐藏。
     新增「删除已下载记录同时删除歌曲文件」（默认开启）；网易云下载歌曲的备注（Comment）始终写入歌曲 ID。
  6. 下载歌曲会自动整理为兼容模式输出：标签按标准写入，封面由「写入封面」开关单独控制（默认开），
     默认正方形 JPEG 500×500 或以下（点读笔预设为高质量专辑封面，以最高像素写入，仍为标准 JPEG），歌词翻译支持经典 / 标准 / 无，
     声道支持默认 / 双声道 / 单声道；音频数据不会降级，仅在不兼容时由同目录 ffmpeg.exe 转为
     同质量的兼容格式（例如 FLAC 保留原始采样率 / 位深 / 声道，MP3 输出为 MPEG-1 Layer III
     并保持原比特率 / 采样率），并通过完整解码与标签校验后才会输出文件。
  7. 搜索下载页执行搜索后才会在搜索框下方显示平台选项与单曲 / 专辑 / 艺术家类别；「解析链接」支持
     歌曲、歌单、专辑与艺术家链接，不受当前平台与类别限制。窗口内容延伸到标题栏，自绘 — / □ / ×
     按钮（播放页与 Cover Flow 中隐藏标题栏并完整占满窗口，并提供全屏按钮）；设置页采用「下载 / 转换与修复 /
     播放与个性化」标签页，设备预设位于「下载」页底部；删除已完成任务只删除音频文件不删除歌词，可在设置中关闭「同步删除文件」；
     GitHub 头像以透明 PNG 显示且无外框；主内容滚动区域严格限制
     在标题栏下方与播放栏上方。Cover Flow 标题区按窗口自适应且不与封面重叠，返回 / 标题 / 计数 / 左右
     切换 / 全屏 / 下载按钮按鼠标或触摸滑动显示并自动隐藏；网易云「我的歌单」分「收藏的歌单」与「创建
     的歌单」两组（收藏在创建上方）；侧边栏「任务」（save 图标）包含「下载 / 转码 / 补全 / 已完成的任务」
     四个标签页，下载与已完成列表可独立清空，运行时侧边栏显示剩余任务数；安装 / 卸载程序启用 DPI 感知。
     任务页支持多文件 / 递归文件夹导入：转码使用 FFmpeg 输出不高于最低源质量的格式/采样率/比特率（高于
     源质量的选项置灰），支持保留元数据/封面/歌词与输出文件夹设置；补全信息优先读取备注中的歌曲 ID，
     无 ID 时按歌名搜索（先网易云音乐，无完全一致结果再搜 QQ 音乐，只接受名称完全一致的结果，仍没有
     则停止并提示失败），按「全新下载音质」全新下载音频并补齐元数据、封面与歌词后输出；新增「补全歌曲ID」
     仅把匹配到的歌曲 ID 写入原文件备注（不改动音频流，不移动/删除/覆盖原文件），以及「覆盖原文件」开关
     （勾选后输出文件夹置灰，新文件先在原文件同目录写入并通过全部校验，再替换原文件并恢复原文件名）；
     相关设置完整同步到主设置页。转码不要求登录，已登录且原文件没有有效歌曲 ID 时按歌名精确匹配并
     写入歌曲 ID 备注，未登录或未匹配到只转码；补全信息与补全歌曲ID 需至少登录一个平台账号。补全信息
     提供精确模式（仅 ID 或名称完全一致的结果，否则不输出并提示）与模糊模式（无完全一致结果时允许
     规范化后名称相近且艺术家相符的歌曲输出并标注相似度，仍无匹配则提示）；批量转码 / 补全 / 补全
     歌曲ID 与批量下载以开始任务时的设置为准，运行期间修改设置只影响之后新发起的任务。
     任务中心在 v1.0.53 进一步升级：列表只显示未完成项目，成功项自动归入「已完成的任务」，失败项标红并跳过；
     顶栏与下载 / 转码 / 补全分区提供暂停（三角）/ 结束（红色方块，确认后中止运行并保留未开始项）/ 清空
     （运行中置灰，暂停或空闲时可用，需确认）；转码 / 补全参数收进齿轮图标的快捷设置弹层，清空列表改为纯图标；
     补全下载最多 3 路并发并显示进度 / 速度 / 剩余时间，可暂停、续传与取消；任意任务存在时关闭窗口需确认并阻止
     休眠 / 关机；单类型任务自然结束或出现失败时闪动任务栏图标，任务栏进度条按单类型整体进度或最后发起的类型显示；
     我的音乐页顶栏选择平台，「我喜欢 / 收藏的歌单 / 创建的歌单」分类展示，点击歌单进入含返回按钮与歌单名称的
     二级视图；修复解析歌单时自动滚动到底部。
     v1.0.54 新增「写入封面」（设置 → 下载 → 元数据，位于元数据写入与高质量专辑封面之间）与「补全封面」
     （补全信息设置与任务页快捷设置）两个独立封面开关；「点读笔」预设改为写入高质量专辑封面；勾选「高质量专辑封面」
     时自动勾选这两个封面开关；设备预设移至设置「下载」页底部。
     v1.0.55 保护已有歌词文件、修复重新开启封面后不生效的问题，并加固设置自动保存。
     v1.1.00 重新设计音乐工作台界面，提供深浅主题与首页快捷入口；保留已有功能和个人数据。
     v1.1.01 恢复全屏播放界面的彩色封面背景，并调整频谱的响应速度。
     v1.1.02 移除界面可见边框，快捷设置复选框统一为开关并自动排列。
     v1.1.03 全屏播放页采用双层反向频谱，进度条居中显示。
     v1.1.04 按测试音和同步录屏校准频谱位置、波高和回落速度。
     v1.1.05 根据多首歌曲的实测结果调整全屏频谱回落速度。
     v1.1.06 首页增加搜索和播放列表，调整导航及播放控件，修正接口错误和播放状态提示。
     v1.1.07 歌单和搜索等列表记住浏览位置，设置和账号页重新进入时回到顶部。全屏频谱分层显示左右声道。
     v1.1.08 快捷方式提示更新为「有趣的全能音乐下载播放工具喵~」。
     v1.1.09 设置支持连续滚动和分类定位。可从歌曲列表收藏、下载或查看艺术家和专辑，点击底栏封面进入播放页。
     v1.1.10 播放页音质菜单跟随封面色，修正下载按钮外框。可在「设置 → 界面与显示」关闭液态玻璃按钮。
     v1.1.11 统一界面动画，优化播放列表切歌。可在「设置 → 界面与显示」关闭动画，重启后恢复系统显卡偏好。
     v1.1.12 优化长歌单加载和播放队列滚动，保留原始曲序和批量操作。
     v1.1.13 改进歌词译文对齐，新增播放页译文开关和官方 MV 入口。修正设置导航，重复启动直接激活原窗口，加强任务期间的电源保护。
     v1.1.14 MV 改为应用内播放与下载，支持画质切换和独立的 MV 保存位置。后台获取官方媒体流，经 FFmpeg 无损封装并校验音视频时间轴。
     v1.1.15 设置页按功能树重排，顶部只显示一级分类，二级导航只显示当前分类的直接子级并随滚动跟随。
     v1.1.16 设置顶部只保留下载、转码、补全、界面与显示、关于 5 个一级分类，音频、元数据、歌词归入下载区块，移除二级导航栏。
     v1.1.17 设置项严格按结构图补齐：转码新增保留歌词文件、内嵌歌词与覆盖原文件；补全支持分平台音质与独立输出目录；控件类型与名称按图统一。底部播放栏新增图标式播放顺序按钮；下拉菜单统一为圆角矩形控件与圆角浮层、Morphicons 对勾图标，设置下拉与路径框增加灰色细边；播放页与 Cover Flow 的返回、顶部操作、切页及播放顺序按钮平时只显示图标、悬停显示圆形/胶囊轮廓，并精简播放页标签与统一音质下拉填充。
     v1.1.18 主界面、播放界面与 Cover Flow 支持异形 / 非正方形封面，保持原始宽高比完整显示不裁剪；网易云高清封面缩放按原图比例请求；Cover Flow 封面圆角与播放界面统一为 16px；设置 > 界面与显示新增「圆角封面」开关（默认开），关闭后全局封面显示为直角。
     v1.1.20 修复窄屏紧凑侧边栏（窗口宽度 681-900px）调整窗口大小后「设置」按钮被底部播放栏遮挡而不可见的问题：紧凑侧边栏限定在标题栏与底部播放栏之间，账号 / 设置按钮始终固定显示在底部；修复触摸设备播放页首次点按歌词区域仅显示歌词大小按钮和翻译开关、不会误触歌词进度跳转，再次点按歌词才跳转进度；歌曲加载 / 缓冲时在底部播放栏与播放页进度条未播放剩余部分显示 Skeleton Screen 流光效果。
     v1.1.19 播放页歌词区域新增悬停快捷工具：鼠标位于歌词区域时显示 Text Size 与 Translate 图标；点按 Text Size 显示 +/- 按钮调整歌词大小，点按 Translate 快捷启用 / 关闭歌词翻译显示；禁用默认右键菜单，所有界面封面右键 / 触摸长按可另存（自动获取最高质量原图并转为 PNG，默认 {title} - {artist}.png），所有界面收藏按钮右键 / 触摸长按可收藏到另一平台（仅登录一个平台时菜单项置灰）；收藏按钮无底框、仅显示空心 / 实心爱心，底栏收藏按钮移至上一首左侧，播放页横版 / 竖版封面外框紧贴图片，侧边栏账号 / 设置固定底部，底栏艺术家与专辑可点击、时间显示稳定，播放页收藏仅显示图标；设置页新增「还原」一级分类与确认后恢复全部默认设置；移除「默认（最高质量）」「默认（原始声道数）」选项，改为平台具象音质与「原始声道数」，补全新增独立声道（最高 / 原始 / 双声道 / 单声道）与全新下载音质「原始」（不重新下载）；更新全部默认值、默认目录（系统音乐 \ Netease / QQMusic / MV）与设备预设「原始」。
  8. 本目录中的 ffmpeg.exe 来自 FFmpeg 官方推荐的 Windows 构建（https://www.gyan.dev/ffmpeg/builds/ ，
     GPLv3 许可，源码见 https://ffmpeg.org/download.html ），仅用于音频格式转换与校验。

兼容性摘要：
  * 最低支持 64 位 Windows 8.1（NT 6.3），并兼容 Windows 10 / 11。
  * 原版 Windows 8（NT 6.2）已停止支持，微软没有为其提供可用的 WebView2 运行时；
    Windows 8 用户请先升级到 Windows 8.1 或更高版本。
  * 在 Windows 8.1 上，WebView2 Runtime 最高为 109 版（微软官方最终支持版本），
    本安装包内置的离线安装程序会自动安装与该系统匹配的版本。
  * Windows 8.1 上系统媒体控制卡片（SMTC）不可用时会自动跳过，不影响播放。
"@
Set-Content -LiteralPath (Join-Path $stage "使用说明.txt") -Value $readme -Encoding UTF8

$compat = @'
MusicHub Windows 8.1+ 兼容性说明
================================

一、目标系统
  * 最低：64 位 Windows 8.1（NT 6.3）。
  * 支持：64 位 Windows 8.1 / 10 / 11。
  * 不支持：32 位 Windows；原版 Windows 8（NT 6.2，2016 年已停止支持，
    微软 Edge/WebView2 未提供可用运行时）。安装包会检测并阻止在 Windows 8 原版上安装。

二、已做的兼容性处理
  1. 应用清单（嵌入 MusicHub.exe）：
     - 声明 Windows 8 / 8.1 / 10 / 11 的 supportedOS GUID；
     - DPI 感知（PerMonitorV2 / PerMonitor / System）、长路径支持；
     - Common Controls v6（TaskDialog 需要）、asInvoker 权限。
  2. 进程随机数依赖：
     - Rust 标准库静态导入 bcryptprimitives.dll!ProcessPrng（仅 Windows 10 1809+ 提供）。
     - 已把导入名改写为 musichub_prng.dll；该组件只依赖 KERNEL32.dll，
       内部改用 SystemFunction036（RtlGenRandom，Windows XP 起可用），
       在 Windows 10/11 上同样正常工作。
  3. 通用 C 运行库（UCRT）：
     - 应用目录自带微软官方可再分发的 UCRT 10.0.19041.789：
       ucrtbase.dll + 15 个 api-ms-win-crt-*.dll 转发器；
     - 这些文件仅依赖 Windows 8 起就存在的 api-ms-win-core-* API 集，
       可覆盖 MusicHub.exe 和 musichub_prng.dll 的全部 CRT 导入；
     - 无需预装 VC++ 运行库，也无需 KB2999226。
  4. WebView2：
     - WebView2Loader.dll 仅依赖 KERNEL32.dll 的 Windows 7+ 既有函数；
     - 随包附带微软官方离线安装程序；缺少运行时会静默安装。
       在 Windows 8.1 上，微软策略是安装最后受支持的 109 版；在 Windows 10/11 上安装当前最新版。
     - Windows 8.1 的 WebView2 109 基于 Chromium 109：
       前端已避免使用 Chromium 109 不支持的特性（例如播放页主题背景不再强依赖 color-mix，
       已提供 rgba 分层回退），逐字歌词、音质、扫码登录等功能均使用 Chromium 109 支持的 API。
  5. 系统媒体控制（SMTC）：
     - Windows 10/11 上正常注册与更新；
     - Windows 8.1 上若 GetForWindow 不可用，初始化失败会被安全忽略，不影响音乐播放。
  6. 窗口与下载相关 Windows API：
     - 仅使用 Windows 8.1 已存在的 Shell/COM/User32 API
       （如 SHChangeNotify、SetCurrentProcessExplicitAppUserModelID、ShutdownBlockReasonCreate、
       SetThreadExecutionState、TaskDialogIndirect 等）。
     - 安装程序为 Unicode NSIS，兼容 Windows 8.1 的 32 位 WOW64 运行环境。

三、验证情况
  * 已完成静态兼容性审计：PE 导入表、延迟导入、清单、UCRT 导出匹配、
    WebView2Loader/兼容组件依赖、NSIS 安装包系统版本检测逻辑。
  * 已在当前 Windows 11（10.0.26200）上实际运行验证：
    - 独立运行版 MusicHub.exe 正常启动并加载目录内的 ucrtbase.dll、musichub_prng.dll、
      WebView2Loader.dll；
    - 独立安装包可静默安装、启动安装后的程序，并可正常卸载；
    - 登录/页面加载、歌曲播放、SMTC 系统媒体卡片均正常工作。
  * 说明：当前环境没有 Windows 8.1 实机或虚拟机，未在真实 Windows 8.1 系统上执行运行时测试；
    Windows 8.1 兼容性结论基于上述导入/依赖审计与微软官方平台支持策略。
'@
Set-Content -LiteralPath (Join-Path $stage "兼容性说明.txt") -Value $compat -Encoding UTF8

# 2b. Lite stage for the app-only installer (exclude the bundled WebView2 Runtime installer).
New-Item -ItemType Directory -Force -Path $stageLite | Out-Null
Get-ChildItem -LiteralPath $stage -File | Where-Object { $_.Name -ne "MicrosoftEdgeWebView2RuntimeInstallerX64.exe" } | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $stageLite $_.Name) -Force
}

# 3. Portable folder on Desktop
Copy-Item -Recurse -Force $stage $portableOut

# 4. NSIS installers on Desktop: full (bundled WebView2 Runtime) and Lite (app only)
$tpl = Get-Content -Raw -Encoding UTF8 (Join-Path $pkg "setup.nsi.in")
function Build-Installer($nsiPath, $stagePath, $outFile, $includeRuntime) {
    $nsi = $tpl.Replace("{{STAGE}}", $stagePath).Replace("{{OUTFILE}}", $outFile).Replace("{{VERSION_DISPLAY}}", $versionDisplay).Replace("{{VERSION_PLAIN}}", $versionPlain).Replace("{{VERSION4}}", $version4).Replace("{{ICON}}", $icon)
    [IO.File]::WriteAllText($nsiPath, $nsi, (New-Object System.Text.UTF8Encoding($true)))
    if (Test-Path -LiteralPath $outFile) { throw "Output already exists: $outFile" }
    Push-Location $pkg
    try {
        & $nsis /V2 "/DINCLUDE_RUNTIME=$includeRuntime" $nsiPath
        if ($LASTEXITCODE -ne 0) { throw "makensis failed ($nsiPath): $LASTEXITCODE" }
    } finally { Pop-Location }
}
$fullNsiPath = Join-Path $stageRoot "setup.generated.nsi"
$liteNsiPath = Join-Path $stageRoot "setup-lite.generated.nsi"
$fullBuilt = Join-Path $stageRoot ("MusicHub-Setup-{0}.exe" -f $versionDisplay)
$liteBuilt = Join-Path $stageRoot ("MusicHub-Setup-{0}-Lite.exe" -f $versionDisplay)
Build-Installer $fullNsiPath $stage $fullBuilt 1
Build-Installer $liteNsiPath $stageLite $liteBuilt 0
Copy-Item -LiteralPath $fullBuilt -Destination $installerOut -Force
Copy-Item -LiteralPath $liteBuilt -Destination $installerLiteOut -Force
if ((Get-FileHash -LiteralPath $fullBuilt -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $installerOut -Algorithm SHA256).Hash -or
    (Get-FileHash -LiteralPath $liteBuilt -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $installerLiteOut -Algorithm SHA256).Hash) {
    throw "Installer copy verification failed."
}
if (-not $SkipInstall) {
    $installDir = Join-Path $env:LOCALAPPDATA "Programs\MusicHub"
    $setup = Start-Process -FilePath $installerOut -ArgumentList @('/S', "/D=$installDir") -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "MusicHub installation failed: $($setup.ExitCode)" }
    $installedExe = Join-Path $installDir "MusicHub.exe"
    if (-not (Test-Path -LiteralPath $installedExe) -or
        (Get-Item -LiteralPath $installedExe).VersionInfo.FileVersion -ne $versionDisplay) {
        throw "Installed MusicHub version did not match $versionDisplay."
    }
}
# Retire only MusicHub's versioned installer files after successful packaging
# and, unless skipped, a successful upgrade. Portable folders are untouched.
Get-ChildItem -LiteralPath $desktop -File | Where-Object {
    if ($_.Name -match '^MusicHub-Setup-v(\d+)\.(\d+)\.(\d+)(?:-Lite)?\.exe$') {
        $candidateVersion = [version]::new([int]$Matches[1], [int]$Matches[2], [int]$Matches[3])
        $candidateVersion -lt [version]::new($verMajor, $verMinor, $verPatch)
    } else { $false }
} | Remove-Item -Force

function Get-DirSize($dir) {
    (Get-ChildItem -LiteralPath $dir -Recurse -File | Measure-Object -Property Length -Sum).Sum
}
function Get-Sha256($path) {
    (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
}
$portableSize = Get-DirSize $portableOut
$installerSize = (Get-Item $installerOut).Length
$installerLiteSize = (Get-Item $installerLiteOut).Length
Write-Host ("Version:   {0}  (Cargo {1}, file version {2})" -f $versionDisplay, ($versionDisplay -replace '^v',''), $version4)
Write-Host ("Portable:  {0}  ({1:N2} MB, {2} bytes)" -f $portableOut, ($portableSize / 1MB), $portableSize)
Write-Host ("Installer (with Runtime): {0}  ({1:N2} MB, {2} bytes)" -f $installerOut, ($installerSize / 1MB), $installerSize)
Write-Host ("Installer (Lite):         {0}  ({1:N2} MB, {2} bytes)" -f $installerLiteOut, ($installerLiteSize / 1MB), $installerLiteSize)
Write-Host ("SHA256 portable exe: {0}" -f (Get-Sha256 (Join-Path $portableOut 'MusicHub.exe')))
Write-Host ("SHA256 installer (with Runtime): {0}" -f (Get-Sha256 $installerOut))
Write-Host ("SHA256 installer (Lite):         {0}" -f (Get-Sha256 $installerLiteOut))
