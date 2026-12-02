import { useState } from "react";
import { PERIODS } from "../lib/constants";
import { useData } from "../context/DataContext";
import { rewardsApi } from "../lib/api";

export default function Shop() {
  const { students, rewards, purchases, config, refreshStudents, refreshRewards } = useData();
  const currency = config?.currency_name || "Celtix";
  const [redeemStudent, setRedeemStudent] = useState("");
  const [rewardName, setRewardName] = useState("");
  const [rewardCost, setRewardCost] = useState(10);
  const [msg, setMsg] = useState(null);
  const rate = config?.coins_per_point || 5;
  const [convPoints, setConvPoints] = useState(1);
  const [convPeriod, setConvPeriod] = useState(config?.current_period || "Period 3");

  const sorted = [...students].sort((a, b) => a.name.localeCompare(b.name));

  async function redeem(reward) {
    const s = students.find((x) => x.id === redeemStudent);
    if (!s) { setMsg({ type: "err", text: "Pick a student first." }); return; }
    if (!reward.active) { setMsg({ type: "err", text: "This reward is inactive." }); return; }
    if (s.coins < reward.cost) { setMsg({ type: "err", text: `${s.name} needs ${reward.cost - s.coins} more ${currency}.` }); return; }
    await rewardsApi.redeemAsTeacher(s.id, reward);
    setMsg({ type: "ok", text: `${s.name} redeemed "${reward.name}".` });
    refreshStudents();
    refreshRewards();
  }
  async function convert() {
    const s = students.find((x) => x.id === redeemStudent);
    if (!s) { setMsg({ type: "err", text: "Pick a student first." }); return; }
    const pts = Math.floor(Number(convPoints));
    if (!(pts > 0)) { setMsg({ type: "err", text: "Enter at least 1 point." }); return; }
    if (s.coins < pts * rate) { setMsg({ type: "err", text: `${s.name} needs ${pts * rate - s.coins} more ${currency}.` }); return; }
    try {
      await rewardsApi.convertAsTeacher(s.id, pts, convPeriod, rate);
      setMsg({ type: "ok", text: `${s.name}: ${pts * rate} ${currency} → +${pts} grade point${pts > 1 ? "s" : ""} in ${convPeriod}.` });
      refreshStudents();
      refreshRewards();
    } catch (e) { setMsg({ type: "err", text: e.message }); }
  }
  async function changePeriod(p, period) { await rewardsApi.updatePurchase(p.id, { period }); refreshRewards(); }
  async function addReward() {
    if (!rewardName.trim()) { alert("Enter a reward name."); return; }
    if (!(rewardCost > 0)) { alert("Cost must be a positive number."); return; }
    await rewardsApi.create(rewardName.trim(), Number(rewardCost));
    setRewardName(""); setRewardCost(10);
    refreshRewards();
  }
  async function editReward(r) {
    const n = prompt("Reward name:", r.name);
    if (n === null) return;
    if (!n.trim()) { alert("Name cannot be empty."); return; }
    const c = Number(prompt("Cost:", r.cost));
    if (!(c > 0)) { alert("Cost must be a positive number."); return; }
    await rewardsApi.update(r.id, { name: n.trim(), cost: c });
    refreshRewards();
  }
  async function toggleReward(r) { await rewardsApi.update(r.id, { active: !r.active }); refreshRewards(); }
  async function removeReward(id) {
    if (!confirm("Delete this reward? This cannot be undone.")) return;
    await rewardsApi.remove(id);
    refreshRewards();
  }

  return (
    <div>
      <h2>Reward Shop</h2>
      <div className="row">
        <select value={redeemStudent} onChange={(e) => setRedeemStudent(e.target.value)}>
          <option value="">Select a student to redeem for…</option>
          {sorted.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.group_name}) — {s.coins} {currency}</option>)}
        </select>
      </div>
      {msg && <div className={"banner " + msg.type}>{msg.text}</div>}
      <div className="section">
        <b>🎓 Convert {currency} to grade points</b>
        <div className="muted" style={{ marginTop: 4 }}>{rate} {currency} = 1 point added to the period's final grade (max 100). Uses the student selected above.</div>
        <div className="row" style={{ marginTop: 10 }}>
          <input type="number" min="1" style={{ maxWidth: 90 }} value={convPoints} onChange={(e) => setConvPoints(e.target.value)} />
          <span className="muted">points = {Math.max(0, Math.floor(Number(convPoints) || 0)) * rate} {currency}</span>
          <select value={convPeriod} onChange={(e) => setConvPeriod(e.target.value)} style={{ maxWidth: 140 }}>
            {PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <button className="teal" onClick={convert}>Convert</button>
        </div>
      </div>
      {rewards.length ? (
        <div className="grid">
          {rewards.map((r) => (
            <div className="card" key={r.id} style={{ opacity: r.active ? 1 : 0.5 }}>
              <div style={{ fontSize: 24 }}>🎁</div>
              <div className="name">{r.name}{r.active ? "" : " (inactive)"}</div>
              <div style={{ color: "#ffc145", margin: "6px 0" }}>¢ {r.cost}</div>
              <button className="teal" style={{ width: "100%" }} disabled={!r.active} onClick={() => redeem(r)}>Redeem for student</button>
              <div className="row" style={{ marginTop: 8, marginBottom: 0 }}>
                <button className="ghost" style={{ flex: 1 }} onClick={() => editReward(r)}>✎ Edit</button>
                <button className="ghost" style={{ flex: 1 }} onClick={() => toggleReward(r)}>{r.active ? "Deactivate" : "Activate"}</button>
              </div>
              <div style={{ textAlign: "right", marginTop: 8 }}><button className="danger" onClick={() => removeReward(r.id)}>Delete</button></div>
            </div>
          ))}
        </div>
      ) : <div className="empty"><h3>No rewards yet</h3>Add one below.</div>}
      <div className="section">
        <b>Add a reward</b>
        <div className="row" style={{ marginTop: 12 }}>
          <input placeholder="Reward name" value={rewardName} onChange={(e) => setRewardName(e.target.value)} />
          <input type="number" min="1" style={{ maxWidth: 110 }} value={rewardCost} onChange={(e) => setRewardCost(e.target.value)} />
          <button className="primary" onClick={addReward}>＋ Add</button>
        </div>
      </div>
      <div className="section">
        <b>Purchase history</b>
        {purchases.length ? (
          <table><tbody>
            <tr><th>Reward</th><th>Student</th><th>Group</th><th>Cost</th><th>Grade period</th><th>Date</th></tr>
            {purchases.slice(0, 30).map((p) => {
              const s = students.find((x) => x.id === p.student_id);
              return <tr key={p.id}><td>{p.reward_name}</td><td>{s ? s.name : "—"}</td><td>{s ? s.group_name : p.group_name}</td><td>¢ {p.cost}</td><td>{p.grade_points > 0 ? (
                <select value={p.period || ""} onChange={(e) => changePeriod(p, e.target.value)}>
                  <option value="">—</option>
                  {PERIODS.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              ) : "—"}</td><td>{p.purchased_at?.slice(0, 10)}</td></tr>;
            })}
          </tbody></table>
        ) : <div className="muted" style={{ marginTop: 8 }}>No purchases yet.</div>}
      </div>
    </div>
  );
}
