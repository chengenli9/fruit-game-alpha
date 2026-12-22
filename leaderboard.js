// leaderboard.js
import { fetchTopScores, fetchMyBest, getSession } from "./supabase.js";

const DOTS = ["#4a5fc1", "#e8505b", "#9b5fc0"];       // blueberry, cherry, grape for ranks 1-3
const top5List = document.getElementById("top5-list");
const rows = document.getElementById("lb-rows");
const mine = document.getElementById("lb-mine");
const popup = document.getElementById("leaderboard-popup");

document.getElementById("leaderboard-btn").addEventListener("click", () => {
  popup.classList.add("open-popup");
  refreshLeaderboard();
});
document.getElementById("close-leaderboard").addEventListener("click", () => {
  popup.classList.remove("open-popup");
});

// Names come from players: always use textContent, never innerHTML.
function cell(tag, text, cls) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

export async function refreshLeaderboard() {
  let top;
  try {
    top = await fetchTopScores(10);
  } catch {
    top5List.replaceChildren(cell("li", "Leaderboard offline", "top5-empty"));
    rows.replaceChildren();
    mine.textContent = "Leaderboard is offline right now.";
    return;
  }
  const session = await getSession();
  const myId = session?.user.id;

  // Top 5 box
  top5List.replaceChildren(...(top.length ? top.slice(0, 5).map((r) => {
    const li = document.createElement("li");
    li.append(cell("span", r.player_name, "top5-name"), cell("span", r.score.toLocaleString()));
    return li;
  }) : [cell("li", "No scores yet", "top5-empty")]));

  // Popup table
  rows.replaceChildren(...top.map((r, i) => {
    const tr = document.createElement("tr");
    if (r.user_id === myId) tr.className = "me";
    const rank = document.createElement("td");
    rank.className = "lb-rank";
    if (i < 3) {
      const dot = document.createElement("span");
      dot.className = "lb-dot";
      dot.style.background = DOTS[i];
      dot.setAttribute("aria-label", `Rank ${i + 1}`);
      rank.append(dot);
    } else {
      rank.textContent = i + 1;
    }
    tr.append(rank, cell("td", r.player_name), cell("td", r.score.toLocaleString(), "lb-score"));
    return tr;
  }));

  // "Your best" line
  if (myId) {
    const best = await fetchMyBest(myId);
    mine.textContent = best
      ? `Your best: ${best.score.toLocaleString()} · rank #${best.rank}`
      : "Play a game to get on the board!";
  } else {
    mine.textContent = "Sign in to get on the leaderboard.";
  }
}
