# Morning QA Readiness Gate
# Planned execution: 09/12/2026
# Read-only business data. No deployment or fixture mutation.

$ErrorActionPreference = "Stop"

$root = "D:\POS_SYSTEM_QA"

$testRoot = Join-Path $root "qa\automation\Testing_POS"

$base = "https://staging.novapos.io.vn"

$baselineApp = "55ee116d203d9738048d9078721115c3ddf353c7"

$baselineQA = "767fa4953d0863e4f94992bc96b0fa3d4c73a2b0"

$approvedOutlet = "e18cd918-24e9-41b0-b733-1eb4e1ac4def"

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"

$ev = Join-Path `
    $root `
    "evidence\AFG_POS\QA_MORNING_READINESS_$stamp.log"

$results = [ordered]@{
    "READY-001" = "BLOCKED"
    "READY-002" = "BLOCKED"
    "READY-003" = "BLOCKED"
    "READY-004" = "BLOCKED"
    "READY-005" = "BLOCKED"
    "READY-006" = "BLOCKED"
    "READY-007" = "BLOCKED"
    "READY-008" = "BLOCKED"
}

$deployedSHA = $null
$remoteMain = $null
$remoteQA = $null
$branch = $null

$stable = $false
$bankConfigured = $false
$expeditorGroups = 0

$credential = $null
$login = $null
$headers = $null
$profile = $null
$settings = $null
$body = $null

function Write-Evidence {
    param([string]$Message)

    Write-Host $Message

    $Message | Out-File `
        -FilePath $ev `
        -Append `
        -Encoding UTF8
}

function Set-Result {
    param(
        [string]$Id,
        [string]$Status,
        [string]$Reason
    )

    $results[$Id] = $Status

    Write-Evidence "${Id}: $Status | $Reason"
}

function Get-Api {
    param(
        [string]$Path,
        [hashtable]$RequestHeaders = @{}
    )

    Invoke-RestMethod `
        -Uri "$base$Path" `
        -Method Get `
        -Headers $RequestHeaders `
        -MaximumRedirection 0 `
        -TimeoutSec 20
}

function Assert-QA {
    param(
        [bool]$Condition,
        [string]$Reason
    )

    if (-not $Condition) {
        throw $Reason
    }
}

Set-Location $root

Write-Evidence "===== QA MORNING READINESS ====="
Write-Evidence "Date: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
Write-Evidence "Baseline APP: $baselineApp"
Write-Evidence "Baseline QA: $baselineQA"

$stage = "INITIALIZATION"

try {

    # ========================================================
    # READY-001: Local QA repository
    # ========================================================

    $stage = "LOCAL_REPOSITORY"

    $branch = git branch --show-current

    $localQA = git rev-parse HEAD

    Write-Evidence "Local branch: $branch"
    Write-Evidence "Local QA SHA: $localQA"

    Assert-QA `
        ($branch -eq "ONLY_TESTING") `
        "INCORRECT_BRANCH"

    $staged = @(
        git diff --cached --name-only
    )

    $dirty = @(
        git status --porcelain
    )

    Write-Evidence "Staged file count: $($staged.Count)"
    Write-Evidence "Working tree change count: $($dirty.Count)"

    Set-Result `
        "READY-001" `
        "PASS" `
        "Correct QA branch; working tree preserved"

    # ========================================================
    # READY-002: Remote branch snapshot
    # Does not fetch, merge or modify local branches.
    # ========================================================

    $stage = "REMOTE_REPOSITORY"

    $remote = @(
        git ls-remote --heads origin
    )

    Assert-QA `
        ($LASTEXITCODE -eq 0) `
        "REMOTE_READ_FAILED"

    $mainLine = @(
        $remote | Where-Object {
            $_ -match '\srefs/heads/main$'
        }
    )

    $qaLine = @(
        $remote | Where-Object {
            $_ -match '\srefs/heads/ONLY_TESTING$'
        }
    )

    Assert-QA `
        ($mainLine.Count -eq 1 -and $qaLine.Count -eq 1) `
        "REMOTE_BRANCH_MISSING"

    $remoteMain = ($mainLine[0] -split '\s+')[0]

    $remoteQA = ($qaLine[0] -split '\s+')[0]

    Write-Evidence "Remote MAIN: $remoteMain"
    Write-Evidence "Remote QA: $remoteQA"

    Write-Evidence "MAIN changed since baseline: $($remoteMain -ne $baselineApp)"

    Write-Evidence "QA changed since baseline: $($remoteQA -ne $baselineQA)"

    Write-Evidence "Local QA matches remote: $($localQA -eq $remoteQA)"

    Write-Evidence "Remote branch inventory:"

    foreach ($line in $remote) {
        Write-Evidence $line
    }

    Set-Result `
        "READY-002" `
        "PASS" `
        "Remote refs retrieved; changes require review"

    # ========================================================
    # READY-003: Staging health and build identity
    # ========================================================

    $stage = "STAGING_HEALTH"

    $version = Get-Api "/version"

    $deployedSHA = [string]$version.commit

    Assert-QA `
        ($deployedSHA -match '^[0-9a-f]{40}$') `
        "INVALID_DEPLOYED_SHA"

    $health = Get-Api "/health"

    $ready = Get-Api "/ready"

    Assert-QA `
        ($health.status -eq "ok") `
        "HEALTH_NOT_OK"

    Assert-QA `
        (
            $ready.status -eq "ready" -and
            $ready.database -eq "connected"
        ) `
        "DATABASE_NOT_READY"

    Write-Evidence "Staging SHA: $deployedSHA"
    Write-Evidence "Health: $($health.status)"
    Write-Evidence "Readiness: $($ready.status)"
    Write-Evidence "Database: $($ready.database)"

    Write-Evidence "Staging changed: $($deployedSHA -ne $baselineApp)"

    Write-Evidence "Staging matches MAIN: $($deployedSHA -eq $remoteMain)"

    Set-Result `
        "READY-003" `
        "PASS" `
        "Health and DB readiness verified"

    # ========================================================
    # READY-004: OpenAPI contract
    # ========================================================

    $stage = "OPENAPI"

    $schema = Get-Api "/openapi.json"

    $required = @(
        "/api/v1/auth/me",
        "/api/v1/outlet/settings",
        "/api/v1/erp/sales",
        "/api/v1/kitchen/expeditor",
        "/api/v1/tables"
    )

    foreach ($path in $required) {

        $route = $schema.paths.PSObject.Properties[$path]

        Assert-QA `
            (
                $null -ne $route -and
                $null -ne $route.Value.PSObject.Properties["get"]
            ) `
            "GET_CONTRACT_MISSING: $path"

        Write-Evidence "GET contract present: $path"
    }

    Set-Result `
        "READY-004" `
        "PASS" `
        "Required GET routes exist"

    # ========================================================
    # READY-005: Existing QA runners
    # ========================================================

    $stage = "RUNNER_INVENTORY"

    $requiredRunners = @(
        "test_playwright_version\api-erp-sales-isolated.spec.ts",
        "test_playwright_version\api-bank-transfer-vietqr-isolated.spec.ts",
        "test_playwright_version\api-layout-recovery-isolated.spec.ts",
        "scripts\qa_pwa_cache_regression.mjs",
        "scripts\qa_pwa_layout_recovery.mjs",
        "scripts\qa_expeditor_regression.mjs"
    )

    foreach ($relative in $requiredRunners) {

        $file = Join-Path $testRoot $relative

        Assert-QA `
            (Test-Path -LiteralPath $file -PathType Leaf) `
            "RUNNER_MISSING: $relative"

        Write-Evidence "Runner available: $relative"
    }

    Assert-QA `
        (Test-Path (Join-Path $testRoot "node_modules")) `
        "NODE_DEPENDENCIES_MISSING"

    Write-Evidence "Node: $(node --version)"

    Set-Result `
        "READY-005" `
        "PASS" `
        "Existing runners available"

    # ========================================================
    # READY-006: Supervisor authentication
    # No credentials or tokens are logged.
    # ========================================================

    $stage = "AUTHENTICATION"

    $credential = Get-Credential `
        -Message "Authorized QA Supervisor account"

    Assert-QA `
        ($null -ne $credential) `
        "CREDENTIAL_CANCELLED"

    $body = @{
        username = $credential.UserName
        password = $credential.GetNetworkCredential().Password
    } | ConvertTo-Json

    $login = Invoke-RestMethod `
        -Uri "$base/api/v1/auth/login" `
        -Method Post `
        -ContentType "application/json" `
        -Body $body `
        -MaximumRedirection 0 `
        -TimeoutSec 20

    Assert-QA `
        ([bool]$login.access_token) `
        "TOKEN_MISSING"

    $headers = @{
        Authorization = "Bearer $($login.access_token)"
    }

    $profile = Get-Api `
        "/api/v1/auth/me" `
        $headers

    Assert-QA `
        (
            $profile.role -eq "SUPERVISOR" -and
            $profile.outlet_id -eq $approvedOutlet
        ) `
        "ROLE_OR_OUTLET_MISMATCH"

    Write-Evidence "Supervisor verified: True"
    Write-Evidence "QA outlet verified: True"

    Write-Evidence "AUDIT_READ: $($profile.permissions -contains 'AUDIT_READ')"

    Write-Evidence "OUTLET_SETTINGS: $($profile.permissions -contains 'OUTLET_SETTINGS')"

    Write-Evidence "TABLE_LAYOUT_MANAGE: $($profile.permissions -contains 'TABLE_LAYOUT_MANAGE')"

    Set-Result `
        "READY-006" `
        "PASS" `
        "Supervisor and approved QA outlet verified"

    # ========================================================
    # READY-007: VietQR configuration readiness
    # Read-only; never display bank details.
    # ========================================================

    $stage = "BANK_READINESS"

    if ($profile.permissions -contains "OUTLET_SETTINGS") {

        try {
            $settings = Get-Api `
                "/api/v1/outlet/settings" `
                $headers

            $bankConfigured = (
                -not [string]::IsNullOrWhiteSpace(
                    [string]$settings.bank_bin
                ) -and

                -not [string]::IsNullOrWhiteSpace(
                    [string]$settings.bank_account_no
                )
            )

            Write-Evidence "Bank configuration present: $bankConfigured"

            if ($bankConfigured) {

                Set-Result `
                    "READY-007" `
                    "PASS" `
                    "Bank fields present; QA ownership and approval still required"

            } else {

                Set-Result `
                    "READY-007" `
                    "BLOCKED" `
                    "BANK_CONFIG_NOT_READY"
            }

        } catch {

            Set-Result `
                "READY-007" `
                "BLOCKED" `
                "BANK_SETTINGS_READ_FAILED"
        }

    } else {

        Set-Result `
            "READY-007" `
            "BLOCKED" `
            "OUTLET_SETTINGS_PERMISSION_MISSING"
    }

    # ========================================================
    # READY-008: Expeditor data readiness
    # Read-only; no order or table details logged.
    # ========================================================

    $stage = "EXPEDITOR_READINESS"

    $canReadExpo = (
        $profile.permissions -contains "VIEW_KDS" -or
        $profile.permissions -contains "SERVE_FOOD"
    )

    if ($canReadExpo) {

        try {
            $expo = @(
                Get-Api `
                    "/api/v1/kitchen/expeditor" `
                    $headers
            )

            $expeditorGroups = @(
                $expo | Where-Object {
                    $null -ne $_
                }
            ).Count

            Write-Evidence "Expeditor active groups: $expeditorGroups"

            if ($expeditorGroups -gt 0) {

                Set-Result `
                    "READY-008" `
                    "PASS" `
                    "Active data available for read-only assertions"

            } else {

                Set-Result `
                    "READY-008" `
                    "BLOCKED" `
                    "NO_ACTIVE_ITEMS"
            }

        } catch {

            Set-Result `
                "READY-008" `
                "BLOCKED" `
                "EXPEDITOR_READ_FAILED"
        }

    } else {

        Set-Result `
            "READY-008" `
            "BLOCKED" `
            "EXPEDITOR_PERMISSION_MISSING"
    }

} catch {

    Write-Evidence "Execution stopped at: $stage"
    Write-Evidence "Readiness requires review"

} finally {

    # Verify deployment stability.

    if ($deployedSHA) {

        try {
            $after = Get-Api "/version"

            $stable = (
                $after.commit -eq $deployedSHA
            )

        } catch {
            $stable = $false
        }
    }

    # Release credential and response objects.

    $credential = $null
    $login = $null
    $headers = $null
    $profile = $null
    $settings = $null
    $body = $null
    $expo = $null

    $passed = @(
        $results.Values | Where-Object {
            $_ -eq "PASS"
        }
    ).Count

    $blocked = @(
        $results.Values | Where-Object {
            $_ -eq "BLOCKED"
        }
    ).Count

    $coreReady = (
        $stable -and
        @(
            $results["READY-001"],
            $results["READY-002"],
            $results["READY-003"],
            $results["READY-004"],
            $results["READY-005"],
            $results["READY-006"]
        ) -notcontains "BLOCKED"
    )

    Write-Evidence ""
    Write-Evidence "===== MORNING READINESS RESULT ====="

    foreach ($id in $results.Keys) {
        Write-Evidence "${id}: $($results[$id])"
    }

    Write-Evidence "PASS: $passed/8"
    Write-Evidence "BLOCKED: $blocked"

    Write-Evidence "Core readiness: $coreReady"

    Write-Evidence "Bank configured: $bankConfigured"
    Write-Evidence "Expeditor groups: $expeditorGroups"

    Write-Evidence "Build stable: $stable"

    Write-Evidence "Business mutation requests: 0"

    Write-Evidence "ERP second outlet: MANUAL_APPROVAL_REQUIRED"

    Write-Evidence "ERP fix: GITHUB_AND_DEPLOY_REVIEW_REQUIRED"

    Write-Evidence "Write tests authorized: False"

    Write-Evidence "Evidence: $ev"

    $content = [System.IO.File]::ReadAllText($ev)

    $content = $content -replace '(?m)[ \t]+(?=\r?$)', ''

    [System.IO.File]::WriteAllText(
        $ev,
        $content,
        [System.Text.UTF8Encoding]::new($false)
    )
}