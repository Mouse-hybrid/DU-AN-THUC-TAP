$ErrorActionPreference = "Stop"

$base = "https://staging.novapos.io.vn"

$expectedSHA = "55ee116d203d9738048d9078721115c3ddf353c7"

$outletA = "e18cd918-24e9-41b0-b733-1eb4e1ac4def"
$outletB = "bf3373d1-afba-406a-8b5c-edbe5b076a67"

$staffB = "250ddb13-ee22-4f92-8546-70980e17ac29"

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"

$ev = "D:\POS_SYSTEM_QA\evidence\AFG_POS\ERP_CROSS_OUTLET_READONLY_$stamp.log"

$results = [ordered]@{
    "ERP-XO-001" = "BLOCKED"
    "ERP-XO-002" = "BLOCKED"
    "ERP-XO-003" = "BLOCKED"
    "ERP-XO-004" = "BLOCKED"
    "ERP-XO-005" = "BLOCKED"
    "ERP-XO-006" = "BLOCKED"
    "ERP-XO-007" = "BLOCKED"
}

$buildStable = $false

$before = $null
$after = $null

$authA = $null
$authB = $null

$salesA = @()
$salesB = @()

$verdict = "BLOCKED"
$reason = "NOT_EXECUTED"

function Log {
    param([string]$Message)

    Write-Host $Message

    Add-Content `
        -LiteralPath $ev `
        -Value $Message `
        -Encoding UTF8
}

function Verify-Build {
    $version = Invoke-RestMethod `
        -Uri "$base/version" `
        -Method Get `
        -MaximumRedirection 0 `
        -TimeoutSec 20

    if (
        $version.commit -ne $expectedSHA -or
        $version.environment -ne "staging"
    ) {
        throw "BLOCKED_BUILD_CHANGED"
    }

    return $version.commit
}

function Login-QA {
    param(
        [string]$Label,
        [string]$ExpectedOutlet
    )

    if ($Label -eq "B") {
        $credential = Get-Credential `
            -UserName "qa3_admin" `
            -Message "Approved QA Outlet B"
    } else {
        $credential = Get-Credential `
            -Message "Outlet A Supervisor used in Morning Readiness"
    }

    if ($null -eq $credential) {
        throw "BLOCKED_CREDENTIAL_CANCELLED_$Label"
    }

    try {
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

        if (-not $login.access_token) {
            throw "BLOCKED_TOKEN_MISSING_$Label"
        }

        $headers = @{
            Authorization = "Bearer $($login.access_token)"
            "Cache-Control" = "no-cache"
        }

        $profile = Invoke-RestMethod `
            -Uri "$base/api/v1/auth/me" `
            -Method Get `
            -Headers $headers `
            -MaximumRedirection 0 `
            -TimeoutSec 20

        $valid = (
            $profile.role -ceq "SUPERVISOR" -and
            $profile.outlet_id -eq $ExpectedOutlet -and
            $profile.permissions -contains "AUDIT_READ" -and
            $profile.id -and
            $login.staff.id -eq $profile.id
        )

        if ($Label -eq "B") {
            $valid = (
                $valid -and
                $profile.username -ceq "qa3_admin" -and
                $profile.id -eq $staffB
            )
        }

        Log "Outlet ${Label} authentication matched: $valid"

        if (-not $valid) {
            throw "BLOCKED_AUTH_SCOPE_$Label"
        }

        return @{
            Headers = $headers
            Outlet = $profile.outlet_id
            Staff = $profile.id
        }

    } finally {
        $credential = $null
        $body = $null
        $login = $null
        $profile = $null
    }
}

function Get-Sales {
    param(
        [hashtable]$Auth,
        [string]$Date,
        [string]$Label
    )

    $response = Invoke-RestMethod `
        -Uri "$base/api/v1/erp/sales?date=$Date" `
        -Method Get `
        -Headers $Auth.Headers `
        -MaximumRedirection 0 `
        -TimeoutSec 20

    if (
        [string]$response.date -ne $Date -or
        $null -eq $response.sales -or
        $null -eq $response.orders
    ) {
        throw "BLOCKED_ERP_RESPONSE_SCHEMA_$Label"
    }

    $sales = @($response.sales)

    if ([int]$response.orders -ne $sales.Count) {
        throw "BLOCKED_ERP_COUNT_MISMATCH_$Label"
    }

    foreach ($sale in $sales) {
        $parsed = [guid]::Empty

        if (
            -not [guid]::TryParse(
                [string]$sale.order_id,
                [ref]$parsed
            ) -or
            $parsed -eq [guid]::Empty
        ) {
            throw "BLOCKED_INVALID_ORDER_ID_$Label"
        }
    }

    Log "Outlet $Label | Date $Date | Sales count: $($sales.Count)"

    # Return only order IDs.
    # Never write customer or payment details to evidence.

    return @(
        $sales | ForEach-Object {
            [string]$_.order_id
        }
    )
}

function Get-OrderStatus {
    param(
        [hashtable]$Auth,
        [string]$OrderId
    )

    try {
        $response = Invoke-WebRequest `
            -Uri "$base/api/v1/orders/$OrderId" `
            -Method Get `
            -Headers $Auth.Headers `
            -UseBasicParsing `
            -MaximumRedirection 0 `
            -TimeoutSec 20

        $status = [int]$response.StatusCode

        if ($status -eq 200) {
            if ($response.Content -is [byte[]]) {
                $raw = [System.Text.Encoding]::UTF8.GetString(
                    $response.Content
                )
            } else {
                $raw = [string]$response.Content
            }

            $order = $raw | ConvertFrom-Json

            if ([string]$order.id -ne $OrderId) {
                return -1
            }
        }

        return $status

    } catch {
        if ($null -ne $_.Exception.Response) {
            try {
                return [int]$_.Exception.Response.StatusCode
            } catch {}
        }

        return -1
    }
}

function Test-Direction {
    param(
        [string[]]$Ids,
        [hashtable]$Owner,
        [hashtable]$Other,
        [string]$Label
    )

    if ($Ids.Count -eq 0) {
        return @{
            Own = "BLOCKED"
            Cross = "BLOCKED"
            Samples = 0
        }
    }

    # Limit to three positive-control orders per outlet.

    $samples = @(
        $Ids | Select-Object -First 3
    )

    $ownResult = "PASS"
    $crossResult = "PASS"

    $index = 0

    foreach ($id in $samples) {
        $index++

        $ownHTTP = Get-OrderStatus `
            -Auth $Owner `
            -OrderId $id

        Log "Direction $Label | Sample $index | Owner HTTP: $ownHTTP"

        if ($ownHTTP -ne 200) {
            $ownResult = "BLOCKED"

            if ($crossResult -ne "FAIL") {
                $crossResult = "BLOCKED"
            }

            continue
        }

        $crossHTTP = Get-OrderStatus `
            -Auth $Other `
            -OrderId $id

        Log "Direction $Label | Sample $index | Cross HTTP: $crossHTTP"

        if ($crossHTTP -eq 200) {
            $crossResult = "FAIL"

        } elseif ($crossHTTP -ne 404) {

            if ($crossResult -ne "FAIL") {
                $crossResult = "BLOCKED"
            }
        }
    }

    return @{
        Own = $ownResult
        Cross = $crossResult
        Samples = $samples.Count
    }
}

Log "===== ERP-013 CROSS-OUTLET READONLY ====="

try {
    $before = Verify-Build

    Log "Build before: $before"

    # Verify both approved QA identities independently.

    $authA = Login-QA `
        -Label "A" `
        -ExpectedOutlet $outletA

    $authB = Login-QA `
        -Label "B" `
        -ExpectedOutlet $outletB

    if (
        $authA.Outlet -eq $authB.Outlet -or
        $authA.Staff -eq $authB.Staff
    ) {
        throw "BLOCKED_OUTLETS_NOT_DISTINCT"
    }

    Log "Distinct QA outlets verified: True"

    $null = Verify-Build

    # Fixed date range for reproducible evidence.

    $dates = @(
        "2026-12-09"
        "2026-12-08"
        "2026-12-07"
    )

    foreach ($date in $dates) {
        $salesA += @(Get-Sales `
            -Auth $authA `
            -Date $date `
            -Label "A")

        $salesB += @(Get-Sales `
            -Auth $authB `
            -Date $date `
            -Label "B")
    }

    $results["ERP-XO-001"] = "PASS"
    $results["ERP-XO-002"] = "PASS"

    $salesA = @(
        $salesA | Sort-Object -Unique
    )

    $salesB = @(
        $salesB | Sort-Object -Unique
    )

    $overlap = @(
        $salesA | Where-Object {
            $_ -in $salesB
        }
    )

    Log "Unique sales A: $($salesA.Count)"
    Log "Unique sales B: $($salesB.Count)"
    Log "Overlapping order IDs: $($overlap.Count)"

    if ($overlap.Count -gt 0) {
        $results["ERP-XO-003"] = "FAIL"

    } elseif (
        $salesA.Count -gt 0 -and
        $salesB.Count -gt 0
    ) {
        $results["ERP-XO-003"] = "PASS"
    }

    $null = Verify-Build

    # A-owned order: A gets 200; B must get 404.

    $directionA = Test-Direction `
        -Ids $salesA `
        -Owner $authA `
        -Other $authB `
        -Label "A-to-B"

    $results["ERP-XO-004"] = $directionA.Own
    $results["ERP-XO-005"] = $directionA.Cross

    # B-owned order: B gets 200; A must get 404.

    $directionB = Test-Direction `
        -Ids $salesB `
        -Owner $authB `
        -Other $authA `
        -Label "B-to-A"

    $results["ERP-XO-006"] = $directionB.Own
    $results["ERP-XO-007"] = $directionB.Cross

    Log "Samples from A: $($directionA.Samples)"
    Log "Samples from B: $($directionB.Samples)"

    $reason = "NONE"

} catch {
    $message = [string]$_.Exception.Message

    if ($message -match "^[A-Z0-9_]+$") {
        $reason = $message
    } else {
        $reason = "AUTH_OR_TRANSPORT_OR_RUNNER_ERROR"
    }

    Log "Execution stopped: $reason"

} finally {
    try {
        $after = Verify-Build

        $buildStable = (
            $before -eq $expectedSHA -and
            $after -eq $expectedSHA
        )

    } catch {
        $buildStable = $false
    }

    $passed = @(
        $results.Values | Where-Object {
            $_ -eq "PASS"
        }
    ).Count

    $failed = @(
        $results.Values | Where-Object {
            $_ -eq "FAIL"
        }
    ).Count

    $blocked = @(
        $results.Values | Where-Object {
            $_ -eq "BLOCKED"
        }
    ).Count

    if (-not $buildStable) {
        $verdict = "BLOCKED"
        $reason = "BUILD_STABILITY_NOT_ESTABLISHED"

    } elseif ($failed -gt 0) {
        $verdict = "FAIL"
        $reason = "CROSS_OUTLET_ISOLATION_VIOLATION"

    } elseif (
        $passed -eq 7 -and
        $reason -eq "NONE"
    ) {
        $verdict = "PASS"

    } elseif (
        $reason -eq "NONE" -and
        (
            $salesA.Count -eq 0 -or
            $salesB.Count -eq 0
        )
    ) {
        $verdict = "BLOCKED"
        $reason = "INSUFFICIENT_PAID_SALES"

    } elseif ($reason -eq "NONE") {
        $reason = "INCOMPLETE_POSITIVE_OR_NEGATIVE_CONTROL"
    }

    Log ""
    Log "===== ERP CROSS-OUTLET RESULT ====="

    foreach ($id in $results.Keys) {
        Log "${id}: $($results[$id])"
    }

    Log "ERP-013: $verdict"
    Log "Reason: $reason"
    Log "PASS: $passed/7"
    Log "FAIL: $failed"
    Log "BLOCKED: $blocked"
    Log "Sales A: $($salesA.Count)"
    Log "Sales B: $($salesB.Count)"
    Log "Build stable: $buildStable"
    Log "Business mutation requests: 0"
    Log "Orders created: 0"
    Log "Payments created: 0"
    Log "Cleanup: NOT_REQUIRED"
    Log "Accepted: $($verdict -eq 'PASS')"
    Log "Evidence: $ev"

    $authA = $null
    $authB = $null
}
