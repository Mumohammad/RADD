# Buraidah customer app (Flutter)

Arabic-first, RTL customer app for booking home/office cleaning and AC cleaning.

> **Unverified in this environment.** Flutter is not installed on the build machine, so this app has not been analyzed, compiled or run. Treat it as reviewed source, not a tested artifact. See `docs/STATUS.md`.

## Run

```bash
flutter pub get
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:4000/api/v1
```

`10.0.2.2` reaches the host machine from the Android emulator. Use the machine LAN URL for a physical device.

## What is implemented

- OTP request/verify with device-bound session persisted in `shared_preferences`.
- Service catalog, room/unit quantity, price preview in integer halalas.
- Address selection/creation with WGS84 coordinates; the API enforces Buraidah zone coverage with PostGIS.
- Date and slot selection from server availability (Friday closed in SAMPLE settings).
- Slot hold → booking with idempotency key → payment intent → provider-hosted checkout URL opened externally.
- Booking list with Riyadh-formatted times and statuses.
- Server remains the source of truth for price, slot, payment and state transitions.

## Not implemented

- Real SMS delivery and production authentication hardening.
- Real payment SDK/deep-link return handling; the provider-hosted page is opened in a browser.
- Photo upload, push notifications, offline queue, maps, and iOS release configuration.
- Cancellation/reschedule UI (API endpoints exist).
