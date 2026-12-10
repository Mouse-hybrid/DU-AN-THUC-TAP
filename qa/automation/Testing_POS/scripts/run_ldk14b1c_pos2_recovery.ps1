param(
    [ValidateSet("PLAN", "EXECUTE")]
    [string]$Mode = "PLAN"
)

& {
    $ErrorActionPreference = "Stop"

    cd D:\POS_SYSTEM_QA

    $sha = "12ec74079dff9c04480a5ccd5482aec5deae025c"
    $build = "9aedf44e5e74bae513e1ff87cd7f7715adfce75f"

    $runner = "qa/automation/Testing_POS/scripts/qa_ldk14b1c_pos2_recovery.mjs"

    if ((git branch --show-current) -ne "ONLY_TESTING") {
        throw "WRONG_BRANCH"
    }

    if ((git rev-parse HEAD) -ne $sha) {
        throw "QA_HEAD_CHANGED"
    }

    if (@(git diff --cached --name-only).Count -ne 0) {
        throw "EXISTING_STAGED_FILES"
    }

    $remote = @(git ls-remote --heads origin refs/heads/ONLY_TESTING)

    if (
        $LASTEXITCODE -ne 0 -or
        $remote.Count -ne 1 -or
        ($remote[0] -split "\s+")[0] -ne $sha
    ) {
        throw "REMOTE_HEAD_MISMATCH"
    }

    $version = Invoke-RestMethod `
        -Uri "https://staging.novapos.io.vn/version" `
        -TimeoutSec 20

    if (
        $version.environment -ne "staging" -or
        $version.commit -ne $build
    ) {
        throw "STAGING_BUILD_CHANGED"
    }

    node --check $runner

    if ($LASTEXITCODE -ne 0) {
        throw "RUNNER_SYNTAX_FAILED"
    }

    function Read-Secret {
        param([string]$Account)

        do {
            $secure = Read-Host `
                "Nhap mat khau $Account" `
                -AsSecureString

            $value = [System.Net.NetworkCredential]::new(
                "",
                $secure
            ).Password
        } while ([string]::IsNullOrWhiteSpace($value))

        return $value
    }

    $variables = @(
        "DES05_SEED_PASSWORD",
        "DES05_SUPERVISOR_PASSWORD",
        "LDK14B1C_POS2_RECOVERY_MODE"
    )

    $saved = @{}

    foreach ($name in $variables) {
        $saved[$name] = [Environment]::GetEnvironmentVariable(
            $name, "Process"
        )
    }

    try {
        if (!$env:DES05_SEED_PASSWORD) {
            $env:DES05_SEED_PASSWORD = Read-Secret `
                "QA3 Waiter/Kitchen/Cashier seed password"
        }

        if (!$env:DES05_SUPERVISOR_PASSWORD) {
            $env:DES05_SUPERVISOR_PASSWORD = Read-Secret `
                "qa3_admin"
        }

        if ($Mode -eq "EXECUTE") {
            Write-Warning "Requires approved QA3 exclusive use."
            Write-Warning "Up to 14 additional business write attempts."
            Write-Warning "CASH payment history will remain in staging."
            Write-Warning "Do not proceed with a placeholder approval."

            if (
                (Read-Host "Type APPROVED_B1C_POS2_RECOVERY") -ne
                "APPROVED_B1C_POS2_RECOVERY"
            ) {
                throw "EXECUTION_CANCELLED"
            }
        }

        $env:LDK14B1C_POS2_RECOVERY_MODE = $Mode

        Write-Host "`n===== LDK-14B.1C POS2 RECOVERY EXECUTION ====="
        Write-Host "Mode: $Mode"
        Write-Host "QA SHA: $sha"
        Write-Host "Staging build: $build"
        Write-Host "Credentials configured: True"

        node $runner

        $code = $LASTEXITCODE

        Write-Host "`nRunner exit code: $code"
        Write-Host "Commit performed: False"

        if ($code -ne 0) {
            throw "RUNNER_NOT_ACCEPTED_REVIEW_EVIDENCE"
        }
    }
    finally {
        foreach ($name in $variables) {
            [Environment]::SetEnvironmentVariable(
                $name,
                $saved[$name],
                "Process"
            )
        }

        Write-Host "Temporary credentials restored: True"
        Write-Host "Execution mode restored: True"
    }
}