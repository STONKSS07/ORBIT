use super::types::WindowAnchor;
use super::verifier::{UserPresenceVerifier, VerificationOutcome, VerifierAvailability};

/// Minimum officially supported Windows build for `IUserConsentVerifierInterop` (Windows 11).
pub(crate) const MIN_SUPPORTED_WINDOWS_BUILD: u32 = 22000;

/// Fail-closed check requiring Windows Build 22000+ (no Windows 10 fallback).
pub(crate) fn is_supported_windows_build(build: Option<u32>) -> bool {
    matches!(build, Some(b) if b >= MIN_SUPPORTED_WINDOWS_BUILD)
}

#[cfg(target_os = "windows")]
mod imp {
    use core::ffi::c_void;
    use core::mem::{size_of, zeroed};

    use windows::core::{factory, HRESULT, HSTRING};
    use windows::Security::Credentials::UI::{
        UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
    };
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::{
        IUserConsentVerifierInterop, RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED,
    };

    use super::{
        is_supported_windows_build, UserPresenceVerifier, VerificationOutcome,
        VerifierAvailability, WindowAnchor,
    };

    /// `RPC_E_CHANGED_MODE` (`0x80010106`): COM/WinRT was already initialized on this
    /// thread in a different apartment model; WinRT calls remain usable, and the caller
    /// must not call `RoUninitialize`.
    const RPC_E_CHANGED_MODE: HRESULT = HRESULT(0x8001_0106u32 as i32);

    #[repr(C)]
    #[allow(non_snake_case)]
    struct OsVersionInfoW {
        dwOSVersionInfoSize: u32,
        dwMajorVersion: u32,
        dwMinorVersion: u32,
        dwBuildNumber: u32,
        dwPlatformId: u32,
        szCSDVersion: [u16; 128],
    }

    #[link(name = "ntdll")]
    extern "system" {
        fn RtlGetVersion(lp_version_information: *mut OsVersionInfoW) -> i32;
    }

    /// Reads the true OS build number directly from `ntdll!RtlGetVersion`, avoiding
    /// compatibility-manifest version spoofing from `GetVersionExW`.
    fn current_windows_build() -> Option<u32> {
        let mut info: OsVersionInfoW = unsafe { zeroed() };
        info.dwOSVersionInfoSize = size_of::<OsVersionInfoW>() as u32;
        let status = unsafe { RtlGetVersion(&mut info) };
        (status == 0).then_some(info.dwBuildNumber)
    }

    /// RAII guard initializing WinRT on the current blocking worker thread.
    struct WinRtThreadGuard {
        should_uninitialize: bool,
    }

    impl WinRtThreadGuard {
        fn init() -> Result<Self, ()> {
            match unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
                Ok(()) => Ok(Self {
                    should_uninitialize: true,
                }),
                Err(err) if err.code() == RPC_E_CHANGED_MODE => Ok(Self {
                    should_uninitialize: false,
                }),
                Err(_) => Err(()),
            }
        }
    }

    impl Drop for WinRtThreadGuard {
        fn drop(&mut self) {
            if self.should_uninitialize {
                unsafe {
                    RoUninitialize();
                }
            }
        }
    }

    /// Maps every documented `UserConsentVerifierAvailability` value; unknown values fail closed.
    pub(crate) fn map_winrt_availability(
        raw: UserConsentVerifierAvailability,
    ) -> VerifierAvailability {
        match raw {
            UserConsentVerifierAvailability::Available => VerifierAvailability::Available,
            UserConsentVerifierAvailability::DeviceNotPresent => {
                VerifierAvailability::DeviceNotPresent
            }
            UserConsentVerifierAvailability::NotConfiguredForUser => {
                VerifierAvailability::NotConfiguredForUser
            }
            UserConsentVerifierAvailability::DisabledByPolicy => {
                VerifierAvailability::DisabledByPolicy
            }
            UserConsentVerifierAvailability::DeviceBusy => VerifierAvailability::DeviceBusy,
            _ => VerifierAvailability::Failed,
        }
    }

    /// Maps every documented `UserConsentVerificationResult` value; unknown values fail closed.
    pub(crate) fn map_winrt_verification_result(
        raw: UserConsentVerificationResult,
    ) -> VerificationOutcome {
        match raw {
            UserConsentVerificationResult::Verified => VerificationOutcome::Verified,
            UserConsentVerificationResult::DeviceNotPresent => {
                VerificationOutcome::DeviceNotPresent
            }
            UserConsentVerificationResult::NotConfiguredForUser => {
                VerificationOutcome::NotConfiguredForUser
            }
            UserConsentVerificationResult::DisabledByPolicy => {
                VerificationOutcome::DisabledByPolicy
            }
            UserConsentVerificationResult::DeviceBusy => VerificationOutcome::DeviceBusy,
            UserConsentVerificationResult::RetriesExhausted => {
                VerificationOutcome::RetriesExhausted
            }
            UserConsentVerificationResult::Canceled => VerificationOutcome::Canceled,
            _ => VerificationOutcome::Failed,
        }
    }

    /// Unifies the generic return interface `T` of
    /// `IUserConsentVerifierInterop::RequestVerificationForWindowAsync<T>` with the concrete
    /// `IAsyncOperation<UserConsentVerificationResult>` type returned by
    /// `UserConsentVerifier::RequestVerificationAsync` without invoking the UWP-only method
    /// or adding an extra crate dependency.
    fn bind_verification_op<Op>(
        _signature_witness: fn(&HSTRING) -> windows::core::Result<Op>,
        result: windows::core::Result<Op>,
    ) -> windows::core::Result<Op> {
        result
    }

    /// Production Windows 11+ Windows Hello verifier backed by WinRT desktop interop.
    pub(crate) struct WindowsHelloVerifier {
        build_probe: fn() -> Option<u32>,
    }

    impl WindowsHelloVerifier {
        pub(crate) const fn new() -> Self {
            Self {
                build_probe: current_windows_build,
            }
        }

        #[cfg(test)]
        pub(crate) const fn with_build_probe(build_probe: fn() -> Option<u32>) -> Self {
            Self { build_probe }
        }
    }

    impl UserPresenceVerifier for WindowsHelloVerifier {
        fn check_availability(&self) -> VerifierAvailability {
            if !is_supported_windows_build((self.build_probe)()) {
                return VerifierAvailability::UnsupportedPlatform;
            }

            let _guard = match WinRtThreadGuard::init() {
                Ok(guard) => guard,
                Err(()) => return VerifierAvailability::Failed,
            };

            let op = match UserConsentVerifier::CheckAvailabilityAsync() {
                Ok(op) => op,
                Err(_) => return VerifierAvailability::Failed,
            };

            match op.join() {
                Ok(raw) => map_winrt_availability(raw),
                Err(_) => VerifierAvailability::Failed,
            }
        }

        fn request_verification(&self, anchor: WindowAnchor, prompt: &str) -> VerificationOutcome {
            if !is_supported_windows_build((self.build_probe)()) {
                return VerificationOutcome::UnsupportedPlatform;
            }

            let Some(raw_hwnd) = anchor.raw_hwnd() else {
                return VerificationOutcome::Failed;
            };
            let hwnd = HWND(raw_hwnd as *mut c_void);

            let _guard = match WinRtThreadGuard::init() {
                Ok(guard) => guard,
                Err(()) => return VerificationOutcome::Failed,
            };

            let interop: IUserConsentVerifierInterop =
                match factory::<UserConsentVerifier, IUserConsentVerifierInterop>() {
                    Ok(interop) => interop,
                    Err(_) => return VerificationOutcome::Failed,
                };

            let message = HSTRING::from(prompt);
            let op =
                match bind_verification_op(UserConsentVerifier::RequestVerificationAsync, unsafe {
                    interop.RequestVerificationForWindowAsync(hwnd, &message)
                }) {
                    Ok(op) => op,
                    Err(_) => return VerificationOutcome::Failed,
                };

            match op.join() {
                Ok(raw) => map_winrt_verification_result(raw),
                Err(_) => VerificationOutcome::Failed,
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use super::{UserPresenceVerifier, VerificationOutcome, VerifierAvailability, WindowAnchor};

    /// Fail-closed stub for non-Windows targets.
    pub(crate) struct WindowsHelloVerifier;

    impl WindowsHelloVerifier {
        pub(crate) const fn new() -> Self {
            Self
        }
    }

    impl UserPresenceVerifier for WindowsHelloVerifier {
        fn check_availability(&self) -> VerifierAvailability {
            VerifierAvailability::UnsupportedPlatform
        }

        fn request_verification(
            &self,
            _anchor: WindowAnchor,
            _prompt: &str,
        ) -> VerificationOutcome {
            VerificationOutcome::UnsupportedPlatform
        }
    }
}

pub(crate) use imp::WindowsHelloVerifier;
#[cfg(all(test, target_os = "windows"))]
pub(crate) use imp::{map_winrt_availability, map_winrt_verification_result};
