import { Door } from "./Door";

/** The privacy notice, in plain words. Open to anyone, so it can be read before joining. */
export default function YourData() {
  return (
    <Door title="How Pots looks after your data" wide>
      <div className="door-words">
        <h2>What's kept</h2>
        <ul>
          <li>Your name, and a passkey for each device you sign in with. There is no password and no email address.</li>
          <li>The payments, pots and labels you add, in a file that belongs only to your account.</li>
          <li>If you connect a bank, the key that fetches your payments. It's kept encrypted and never shown again.</li>
        </ul>
        <h2>Who can see it</h2>
        <ul>
          <li>You, and the people you invite to share your pots.</li>
          <li>The person who runs this Pots sees your name, when you were last here and how much space you use. Pots never shows them your payments.</li>
          <li>They do look after the computer your file is on, so join a Pots run by someone you trust.</li>
        </ul>
        <h2>What's never done</h2>
        <ul>
          <li>Your data isn't sold, shared or used for advertising, and there is no tracking.</li>
          <li>Statements you upload are read and then thrown away. Only the payments in them are kept.</li>
        </ul>
        <h2>Leaving</h2>
        <ul>
          <li>Download everything, or delete your account, on the Account page. Deleting removes your file and your passkeys straight away. If the person who runs this Pots makes backups, a copy stays in those until they're replaced.</li>
        </ul>
      </div>
      <button className="btn block" onClick={() => (window.history.length > 1 ? window.history.back() : window.location.assign("/"))}>
        Back
      </button>
    </Door>
  );
}
