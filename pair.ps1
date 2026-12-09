$connectionPath = Join-Path $env:LOCALAPPDATA 'eKoolStudentMCP\connection.json'
if (-not (Test-Path -LiteralPath $connectionPath)) { throw 'Start the MCP server once before pairing.' }
$connection = Get-Content -Raw -LiteralPath $connectionPath | ConvertFrom-Json
Set-Clipboard -Value $connection.token
Write-Host 'Local pairing key copied. Paste it into the eKool Student MCP extension settings. Do not paste it into chat.'
