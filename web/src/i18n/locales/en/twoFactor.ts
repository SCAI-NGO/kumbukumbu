// SPDX-License-Identifier: AGPL-3.0-or-later
// Two-factor sign-in (ADR 0135, 0136): web/src/twoFactor.
export default {
  code: {
    label: "Code from your authenticator app",
    signInLabel: "Code from your authenticator app or a recovery code",
    hint: "Six digits, from Bitwarden, Aegis, 2FAS or a similar app.",
  },
  stepUp: {
    usePassword: "Use password instead",
    useCode: "Use a code instead",
  },
  signIn: {
    lead: "Your account has two-factor sign-in. Enter the code your authenticator app shows now.",
    submit: "Sign in",
    back: "Back",
    removed: "An admin removed your two-factor sign-in on {{date}}. Set it up again in Settings › Account.",
  },
  forgot: {
    lead: "Your account has two-factor sign-in: enter a code from your authenticator app, or a recovery code.",
  },
  row: {
    title: "Two-factor sign-in",
    off: "Off. With it on, signing in asks for a code from an authenticator app too.",
    on: "On since {{date}}. Recovery codes left: {{left}}.",
    setUp: "Set up…",
    newCodes: "New recovery codes…",
    turnOff: "Turn off…",
  },
  setup: {
    title: "Set up two-factor sign-in",
    scan: "Scan this code with your authenticator app (Bitwarden, Aegis, 2FAS, Google Authenticator, 1Password).",
    qr: "QR code to scan with your authenticator app",
    manual: "Or type this key into the app",
    copyKey: "Copy key",
    confirm: "Enter the code the app shows now, to check it works.",
    turnOn: "Turn on",
    busy: "Starting…",
  },
  codes: {
    title: "Your recovery codes",
    lead: "Each code signs you in once in place of your authenticator app, should you lose your phone. Keep them in your password manager or print them. They are shown only now.",
    label: "Recovery codes",
    download: "Download",
    file: "Kumbu² recovery codes for two-factor sign-in. Each works once.\n\n{{codes}}\n",
    stored: "I have stored these codes",
    first: "Download or copy them first.",
    lock: "Save the recovery codes first",
    leaveTitle: "You haven't saved your recovery codes",
    leaveText: "Without them, a lost phone locks you out until an admin helps. You won't see these codes again.",
  },
  newCodes: {
    title: "New recovery codes",
    text: "Your old recovery codes stop working, and ten new ones are shown once.",
    make: "Make new codes",
  },
  turnOff: {
    title: "Turn off two-factor sign-in?",
    text: "Signing in will ask for your password only. Your recovery codes stop working.",
    action: "Turn off",
  },
  required: {
    title: "Set up two-factor sign-in",
    lead: "This server asks everyone to sign in with a code from an authenticator app as well. Set it up to go on.",
    start: "Set up now",
    signOut: "Sign out",
    signOutFailed: "Signing out didn't work. Try again.",
  },
  admin: {
    column: "Two-factor",
    on: "Two-factor on",
    remove: "Remove two-factor sign-in…",
    removePrimary: "Only the primary admin can turn off their own two-factor sign-in, in Settings.",
    removeTitle: "Remove two-factor sign-in of {{name}}?",
    removeText: "For a lost phone with no recovery codes left. {{name}} then signs in with the password alone, and is told so at the next sign-in.",
    removeAction: "Remove",
  },
} as const;
