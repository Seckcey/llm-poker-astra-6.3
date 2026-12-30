[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')]
    [string] $SshHost
)

$ErrorActionPreference = 'Stop'
$worker = Join-Path -Path $PSScriptRoot -ChildPath 'worker.js'
$arguments = @($worker, $SshHost)
$settings = & ssh -G $SshHost 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Check the OpenSSH configuration for this host.' }

# Keep the existing SSH host key pinned when a LAN alias is reached over Tailscale.
$knownName = ($settings | Where-Object { $_ -match '^hostname ' } | Select-Object -First 1) -replace '^hostname ', ''
if (Get-Command tailscale -ErrorAction SilentlyContinue) {
    $address = & tailscale ip -4 $SshHost 2>$null | Select-Object -First 1
    if ($LASTEXITCODE -eq 0 -and $address -match '^100\.\d+\.\d+\.\d+$' -and $knownName) {
        $arguments += @($address, $knownName)
    }
}
& node @arguments
if ($LASTEXITCODE -ne 0) { throw 'Worker exited. Check SSH access and the remote web container.' }
