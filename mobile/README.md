# Pots: the phone app

One app for iPhone and Android, written in React Native with
[Expo](https://docs.expo.dev). It replaces the SwiftUI app in `../ios`, which
stays until this one has been used for a while.

It needs iOS 16.4 or Android 7, and a Pots server at an `https://` address.

## What it does

- **Pots, Dashboard, To review and Settings**, as on the web: budgets, order,
  moving and splitting payments, confirming labels, every Dashboard graph.
- **Opens at once, with or without the server.** Screens read the phone's own
  copy. When the server doesn't answer, a banner says so and how old the figures
  are. Changes are drawn straight away, kept on the phone and sent in order when
  the server is back.
- **Signs in through the phone's browser,** with the person's passkey. The app
  never sees the passkey: it gets a one-time code and swaps it for a token.
- **Widgets** on the Home Screen of both, and the Lock Screen of an iPhone.
- **A lock** with a face, a fingerprint or the phone's passcode.

Adding, renaming and deleting pots, statements and bank connections are still on
the web. Settings opens it.

## How it works

| Part | Where |
|---|---|
| Screens (a file each, [Expo Router](https://docs.expo.dev/router/introduction/)) | `src/app/` |
| Dashboard graphs | `src/dashboard/` |
| Sheets for moving, splitting and labelling | `src/sheets/` |
| Buttons, rows, charts, the Banknote look | `src/ui/` |
| The phone's copy, changes waiting to be sent, figures | `src/lib/` |
| Widgets, one file for each kind of phone | `src/widgets/` |

`src/lib/store.ts` is the heart of it: **what a screen shows = the server's last
answer + the changes it doesn't have yet.** The server's answer is never edited,
so once a change is sent, or refused, the right figures come back by themselves.
`src/lib/changes.ts` has every change: what to send, and how to draw it meanwhile.

The copy is in an encrypted database, and its key never leaves the phone's keychain, so
a backup of the phone can't be used to read it. Signing out deletes it.

## Settings for a build

Set these in the environment. `app.config.ts` reads them.

| Name | What it's for |
|---|---|
| `POTS_APP_ID` | The app's name to the phone and the stores, like `com.yourname.pots`. **Choose it before the first real build**; it can't change later. |
| `POTS_SERVER` | The server a new phone signs in to, like `https://pots.example.com`. Leave it out and the app asks for the address. |
| `EAS_PROJECT_ID` | Only for Expo's cloud builds: `eas init` gives it to you. |
| `POTS_ALLOW_HTTP=1` | Only for trying it against a server on the same computer. Never for a build you give anyone. |

## Try it with made-up data

From the repository root (Git Bash on Windows):

```bash
scripts/sandbox/run.sh seed && scripts/sandbox/run.sh serve     # terminal 1
API_TARGET=http://localhost:8100 npm --prefix frontend run dev -- --port 5180   # terminal 2
```

Then in `mobile/`, with an Android emulator open:

```bash
npm install
export POTS_SERVER=http://localhost:5180 POTS_ALLOW_HTTP=1
adb reverse tcp:5180 tcp:5180
npx expo run:android
```

Pick a made-up person when the browser opens.

```bash
npm run typecheck && npm test     # checks
```

## Android

You need a JDK (17 or later) and Android's SDK, which Android Studio installs.

```bash
export POTS_APP_ID=com.yourname.pots
npx expo prebuild -p android
cd android && ./gradlew assembleRelease
```

The app is `android/app/build/outputs/apk/release/app-release.apk`. Send it to the
phone, open it, and allow installing from that source.

Out of the box it's signed with the test key that comes with React Native. That's
fine on your own phone. Before giving it to anyone else, make a key of your own, or
let Expo's cloud builds keep one: a phone only accepts an update signed with the
same key, so changing it later means installing from scratch.

**On Windows,** a long folder name can stop the build with *Filename longer than 260
characters*. The `ninja` in Android's CMake 3.22.1 is too old for long paths. Install
CMake 3.31 as well (`sdkmanager "cmake;3.31.6"`) and copy its `bin/ninja.exe` over the
one in `cmake/3.22.1/bin/`.

## iPhone, on a Mac

> **Not tried yet.** This app was written and tested on Windows with an Android
> emulator. Nobody has built it for an iPhone.

```bash
cd mobile && npm install
export POTS_APP_ID=com.yourname.pots
npx expo prebuild -p ios
open ios/Pots.xcworkspace
```

In Xcode, choose your team under *Signing & Capabilities* for **both** targets, the app
and the widgets, then run it on your phone. Both need the same *App Group*
(`group.` and then your app ID). To leave it on a phone, use *Product > Scheme > Edit
Scheme* and set *Run* to *Release*. With a free Apple account it stops opening after 7 days
and needs building again.

### To check on the iPhone

1. **Sign in**: the browser sheet opens, Face ID accepts your passkey, and it comes
   back to your pots. Try it with the app closed in between.
2. **Server off**: stop the server, force-quit the app and open it. Your last figures
   are there with the banner. Confirm a payment, start the server, and see the change
   arrive on the web.
3. **Dashboard**: a swipe that starts on a graph scrolls the page. Holding, then
   sliding, reads a month.
4. **Pots**: hold a pot and drag it. Edit budgets. The order matches the web.
5. **Widgets**: add both Home Screen sizes and both Lock Screen ones. The figures match
   Pots. Check them tinted, and in Night.
6. **The lock**: turn it on, close the app, open it. The app switcher shows the cover
   rather than your figures.
7. **Look**: figures are in New York. Try Night, the largest text size, and VoiceOver
   on a pot and a graph.

## Expo's cloud builds (TestFlight, without a Mac)

`eas.json` is ready. You need a free [Expo account](https://expo.dev/signup) and, for an
iPhone, the Apple Developer Program.

```bash
npm install -g eas-cli
cd mobile
eas login
eas init                                # prints the project's ID: export it as EAS_PROJECT_ID
eas env:create --name POTS_APP_ID --value com.yourname.pots --environment production --visibility plaintext
#   the same for EAS_PROJECT_ID and POTS_SERVER, and for --environment preview

eas build -p android --profile preview  # an .apk to send to people
eas build -p ios --profile production   # then, for TestFlight:
eas submit -p ios
```

A cloud build sends this folder's code to Expo. It holds no payments and no keys.

TestFlight builds stop opening after 90 days, so send a new one before then.
