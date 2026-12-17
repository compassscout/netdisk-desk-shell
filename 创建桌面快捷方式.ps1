$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop '网盘桌面壳.lnk'

$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($lnk)
$sc.TargetPath = Join-Path $root '启动.bat'
$sc.WorkingDirectory = $root
$sc.IconLocation = Join-Path $root 'assets\icon.ico'
$sc.WindowStyle = 7
$sc.Description = '网盘桌面壳 · 常用网盘聚合'
$sc.Save()

Write-Host "已创建桌面快捷方式：$lnk"
Write-Host "（删除这个 .lnk 即可取消，不影响程序本体）"