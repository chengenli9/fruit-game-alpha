// account.js
// "Signed in as … / Sign out" (or "Playing as guest / Sign in") under the Top 5 box.
import { getSession, fetchMyProfile, signOut, onAuthChange } from "./supabase.js";
import { openOverlay } from "./auth-overlay.js";
import { refreshLeaderboard } from "./leaderboard.js";

const box = document.getElementById("account-box");
const signedInEl = document.getElementById("account-signed-in");
const guestEl = document.getElementById("account-guest");
const nameEl = document.getElementById("account-name");
const signOutBtn = document.getElementById("sign-out-btn");

export async function refreshAccount() {
  const session = await getSession();
  box.hidden = false;
  signedInEl.hidden = !session;
  guestEl.hidden = !!session;
  if (session) {
    const profile = await fetchMyProfile();
    nameEl.textContent = profile?.player_name ?? session.user.email ?? "Player"; // textContent: names are player input
  }
}

signOutBtn.addEventListener("click", async () => {
  signOutBtn.disabled = true;                  // only while the request runs
  const { error } = (await signOut()) ?? {};
  signOutBtn.disabled = false;
  if (error) { console.warn("Sign out failed", error); return; }
  await refreshAccount();
  refreshLeaderboard();                        // removes the "your row" highlight
  openOverlay();                               // slide the sign-in card back down
});

document.getElementById("sign-in-btn").addEventListener("click", () => openOverlay());

export function initAccount() {
  refreshAccount();
  onAuthChange(() => {                         // also covers sign-out in another tab
    refreshAccount();
    refreshLeaderboard();                      // highlight (or un-highlight) your row
  });
}
