Android build 14 updates the patched TuneCraft installation (com.tunecraft.trial). Choose the APK or extract the same APK from the ZIP. The original Expo installation uses a different package and signing key.

- Includes the 1.0.8 slider changes and lock-screen Next and Previous controls.
- Uses backend search without shipping a YouTube API key.
- Offers to open the selected video in YouTube after an HTTP failure on the backend audio route while the player is in the foreground.

Known limitation: in-app playback remains unreliable. Some media requests require sign-in. The external playback option and slider behavior need device testing. The source archive contains the backend, not the deleted Expo project.

The slider reference script documents the binary patch for the exact intermediate 1.0.7 Hermes bundle. It requires the original bundle and the intermediate http.bundle and does not rebuild the full APK.
