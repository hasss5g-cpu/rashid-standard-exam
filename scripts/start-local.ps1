param([int]$Port = 8787)

$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot -Parent
Set-Location $project

$nodeCandidates = @()
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) { $nodeCandidates += $nodeCommand.Source }
if ($env:DSH_NODE_EXECUTABLE) { $nodeCandidates += $env:DSH_NODE_EXECUTABLE }
$nodeCandidates += (Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe')
$node = $nodeCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

if (-not $node) {
  throw 'لم يُعثر على Node.js. ثبّت Node.js 24 أو أحدث ثم أعد المحاولة.'
}
if (-not (Test-Path -LiteralPath (Join-Path $project 'node_modules\busboy'))) {
  throw 'الاعتماديات غير مثبتة. شغّل أولًا: pnpm install'
}
if (-not $env:PORT) { $env:PORT = [string]$Port }

Write-Host 'جارٍ تشغيل بوابة الاختبار المعياري…'
& $node 'server\index.js'
