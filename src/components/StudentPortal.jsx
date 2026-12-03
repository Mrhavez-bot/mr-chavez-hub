import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useData } from "../context/DataContext";
import { rewardsApi } from "../lib/api";
import { PERIODS, SKILLS } from "../lib/constants";
import { computeGrade, weightsText, fmtPct, medalIcon, medalLabel, attendanceStats, taskPct, scoresDetail, scoresPct, examSetup, examColumns, projectForGroupPeriod, projectPct, languagePortfolioPct } from "../lib/calc";
import { bandOf } from "../lib/rubric";
import SpotifyPlayer from "./SpotifyPlayer";
import WelcomeVideoModal from "./WelcomeVideoModal";
import Announcements from "./Announcements";
import Surveys from "./Surveys";

const TABS = [
  ["sdashboard", "🏠 My Dashboard"],
  ["sannouncements", "📢 Announcements"],
  ["sshop", "🎁 Reward Shop"],
  ["sattendance", "📅 My Attendance"],
  ["stasks", "✓ My Tasks"],
  ["sscores", "📝 My Exam"],
  ["slp", "📚 My Language Portfolio"],
  ["sproject", "📁 My Project"],
  ["sgrades", "🎯 My Grades"],
  ["ssurveys", "🗳 Surveys"]
];

function PeriodPicker({ period, setPeriod }) {
  return (
    <div className="row">
      <select value={period} onChange={(e) => setPeriod(e.target.value)}>
        {PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}
      </select>
    </div>
  );
}

export default function StudentPortal({ ui, setUi }) {
  const { profile } = useAuth();
  const data = useData();
  const { students, rewards, purchases, config, reload } = data;
  const [tab, setTab] = useState("sdashboard");
  const [period, setPeriod] = useState(PERIODS[0]);
  const [msg, setMsg] = useState(null);

  const me = students.find((s) => s.id === profile.student_id);
  const currency = config?.currency_name || "Celtix";
  const [showWelcome, setShowWelcome] = useState(me && !me.welcome_seen && !!config?.welcome_video_url);

  if (!me) return <div className="empty"><h3>Your student record could not be found.</h3></div>;

  async function studentRedeem(reward) {
    if (!reward.active || me.coins < reward.cost) return;
    if (!confirm(`Redeem "${reward.name}" for ${reward.cost} ${currency}?`)) return;
    try {
      await rewardsApi.redeemAsStudent(reward.id);
      setMsg({ type: "ok", text: `Redeemed "${reward.name}".` });
      reload();
    } catch (e) {
      setMsg({ type: "err", text: e.message });
    }
  }

  const gr = computeGrade(data, me.id, me.group_name, period);
  const rate = config?.coins_per_point || 5;
  const convPeriod = config?.current_period || "Period 3";
  const grConv = computeGrade(data, me.id, me.group_name, convPeriod);
  const maxByCoins = Math.floor(me.coins / rate);
  const maxByGrade = grConv.final == null ? maxByCoins : Math.max(0, Math.ceil(100 - grConv.final));
  const maxPoints = Math.min(maxByCoins, maxByGrade);
  async function convertPoints(pts) {
    setMsg(null);
    try {
      await rewardsApi.convertAsStudent(pts, convPeriod);
      setMsg({ type: "ok", text: `Converted ${pts * rate} ${currency} into +${pts} grade point${pts > 1 ? "s" : ""} for ${convPeriod}.` });
      reload();
    } catch (e) {
      setMsg({ type: "err", text: e.message });
    }
  }

  return (
    <div>
      {showWelcome && <WelcomeVideoModal videoUrl={config.welcome_video_url} onClose={() => setShowWelcome(false)} />}
      <SpotifyPlayer url={config?.spotify_playlist_url} />
      <nav className="nav">
        {TABS.map(([key, label]) => (
          <button key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>
      <main>
        {tab === "sannouncements" && <Announcements mode="student" myGroup={me.group_name} />}
        {tab === "ssurveys" && <Surveys mode="student" myStudentId={me.id} myGroup={me.group_name} />}
        {tab === "sdashboard" && (
          <div>
            <h2>My Dashboard</h2>
            <PeriodPicker period={period} setPeriod={setPeriod} />
            <div className="stats">
              <div className="stat"><b>{me.coins}</b><span>{currency} balance</span></div>
              <div className="stat"><b>{me.group_name}</b><span>Group</span></div>
              <div className="stat"><b>{gr.final == null ? "—" : gr.final + "%"} {gr.final == null ? "" : medalIcon(gr.medal)}</b><span>Final grade ({period}){gr.bonus > 0 ? ` · +${gr.bonus} from coins` : ""}</span></div>
            </div>
            <div className="grid">
              <div className="card"><b>Attendance</b><div style={{ fontSize: 22, color: "#ffc145", marginTop: 6 }}>{fmtPct(gr.attendance)}</div></div>
              <div className="card"><b>Tasks</b><div style={{ fontSize: 22, color: "#ffc145", marginTop: 6 }}>{fmtPct(gr.tasks)}</div></div>
              <div className="card"><b>Exam</b><div style={{ fontSize: 22, color: "#ffc145", marginTop: 6 }}>{fmtPct(gr.scores)}</div></div>
              <div className="card"><b>Project</b><div style={{ fontSize: 22, color: "#ffc145", marginTop: 6 }}>{gr.hasProject ? (gr.project == null ? "Missing" : gr.project + "%") : "N/A"}</div></div>
            </div>
          </div>
        )}

        {tab === "sshop" && (
          <div>
            <h2>Reward Shop</h2>
            <div className="stats"><div className="stat"><b>{me.coins}</b><span>Your {currency}</span></div></div>
            {msg && <div className={"banner " + msg.type}>{msg.text}</div>}
            <div className="card" style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 24 }}>🎓</div>
              <div className="name">Convert {currency} to grade points</div>
              <div className="muted" style={{ margin: "6px 0" }}>{rate} {currency} = +1 point on your {convPeriod} final grade (it never goes above 100).</div>
              {grConv.final != null && <div className="small">Your {convPeriod} grade now: <b>{grConv.final}%</b>{grConv.bonus > 0 ? ` (includes +${grConv.bonus} from coins)` : ""}</div>}
              <div className="row" style={{ marginTop: 10, marginBottom: 0 }}>
                {[1, 2, 3].filter((n) => n <= maxPoints).map((n) => (
                  <button key={n} className="teal" onClick={() => convertPoints(n)}>+{n} pt{n > 1 ? "s" : ""} ({n * rate} {currency})</button>
                ))}
                {maxPoints > 3 && <button className="teal" onClick={() => convertPoints(maxPoints)}>+{maxPoints} pts ({maxPoints * rate} {currency})</button>}
                {maxPoints < 1 && <span className="muted">{maxByCoins < 1 ? `You need at least ${rate} ${currency}.` : "Your grade is already 100."}</span>}
              </div>
            </div>
            {rewards.filter((r) => r.active).length ? (
              <div className="grid">
                {rewards.filter((r) => r.active).map((r) => {
                  const can = me.coins >= r.cost;
                  return (
                    <div className="card" key={r.id}>
                      <div style={{ fontSize: 24 }}>🎁</div>
                      <div className="name">{r.name}</div>
                      <div style={{ color: "#ffc145", margin: "6px 0" }}>¢ {r.cost}</div>
                      <button className="teal" style={{ width: "100%" }} disabled={!can} onClick={() => studentRedeem(r)}>{can ? "Redeem" : `Not enough ${currency}`}</button>
                    </div>
                  );
                })}
              </div>
            ) : <div className="empty"><h3>No rewards available right now</h3></div>}
            <div className="section">
              <b>My purchase history</b>
              {purchases.filter((p) => p.student_id === me.id).length ? (
                <table><tbody>
                  <tr><th>Reward</th><th>Cost</th><th>Period</th><th>Date</th></tr>
                  {purchases.filter((p) => p.student_id === me.id).map((p) => (
                    <tr key={p.id}><td>{p.reward_name}</td><td>¢ {p.cost}</td><td>{p.grade_points > 0 ? p.period : "—"}</td><td>{p.purchased_at?.slice(0, 10)}</td></tr>
                  ))}
                </tbody></table>
              ) : <div className="muted" style={{ marginTop: 8 }}>No purchases yet.</div>}
            </div>
          </div>
        )}

        {tab === "sattendance" && (() => {
          const att = attendanceStats(data.attendance, me.id, me.group_name, period);
          const recs = data.attendance.filter((a) => a.student_id === me.id && a.group_name === me.group_name && a.period === period).sort((a, b) => (a.date < b.date ? 1 : -1));
          return (
            <div>
              <h2>My Attendance</h2>
              <PeriodPicker period={period} setPeriod={setPeriod} />
              {att ? (
                <div className="stats">
                  <div className="stat"><b style={{ color: "#2dd4bf" }}>{att.presentPct}%</b><span>Present</span></div>
                  <div className="stat"><b style={{ color: "#ffc145" }}>{att.latePct}%</b><span>Late</span></div>
                  <div className="stat"><b style={{ color: "#ff6b6b" }}>{att.absentPct}%</b><span>Absent</span></div>
                </div>
              ) : <div className="empty"><h3>No attendance recorded yet for {period}</h3></div>}
              {!!recs.length && <table><tbody><tr><th>Date</th><th>Status</th></tr>{recs.map((r) => <tr key={r.id}><td>{r.date}</td><td>{r.status}</td></tr>)}</tbody></table>}
            </div>
          );
        })()}

        {tab === "stasks" && (() => {
          const groupTasks = data.tasks.filter((t) => t.group_name === me.group_name && t.period === period);
          return (
            <div>
              <h2>My Tasks</h2>
              <PeriodPicker period={period} setPeriod={setPeriod} />
              <div className="stats"><div className="stat"><b>{fmtPct(taskPct(data.tasks, data.taskResults, me.id, me.group_name, period))}</b><span>Completion</span></div></div>
              {groupTasks.length ? (
                <table><tbody>
                  <tr><th>Task</th><th>Result</th></tr>
                  {groupTasks.map((t) => {
                    const r = data.taskResults.find((x) => x.task_id === t.id && x.student_id === me.id);
                    return <tr key={t.id}><td>{t.title}</td><td>{r ? r.status : "Not graded yet"}</td></tr>;
                  })}
                </tbody></table>
              ) : <div className="empty"><h3>No tasks yet for {period}</h3></div>}
            </div>
          );
        })()}

        {tab === "sscores" && (() => {
          const map = scoresDetail(data.scores, me.id, me.group_name, period);
          return (
            <div>
              <h2>My Exam</h2>
              <PeriodPicker period={period} setPeriod={setPeriod} />
              <div className="stats"><div className="stat"><b>{fmtPct(scoresPct(data.scores, me.id, me.group_name, period, data.examConfig))}</b><span>Overall Average</span></div></div>
              <table><tbody>
                <tr><th>{examSetup(data.examConfig, me.group_name, period).mode === "overall" ? "Exam" : "Skill"}</th><th>Score</th></tr>
                {examColumns(examSetup(data.examConfig, me.group_name, period)).map((sk) => <tr key={sk}><td>{sk === "Overall" ? "Overall exam grade" : sk}</td><td>{map[sk] == null ? <span className="muted">Not evaluated</span> : map[sk] + "%"}</td></tr>)}
              </tbody></table>
            </div>
          );
        })()}

        {tab === "slp" && (() => {
          const value = languagePortfolioPct(data.languagePortfolio, me.id, me.group_name, period);
          return (
            <div>
              <h2>My Language Portfolio</h2>
              <PeriodPicker period={period} setPeriod={setPeriod} />
              <div className="stats"><div className="stat"><b>{fmtPct(value)}</b><span>Language Portfolio</span></div></div>
              {value == null && <div className="empty"><h3>Not evaluated yet for {period}</h3></div>}
            </div>
          );
        })()}

        {tab === "sproject" && (() => {
          const proj = projectForGroupPeriod(data.projects, me.group_name, period);
          if (!proj) return <div><h2>My Project</h2><PeriodPicker period={period} setPeriod={setPeriod} /><div className="empty"><h3>No project assigned for {period}</h3></div></div>;
          const pp = projectPct(data.projects, data.criteria, data.projectResults, me.id, me.group_name, period, { teamMembers: data.projectTeamMembers, teamResults: data.projectTeamResults });
          const projCriteria = data.criteria.filter((c) => c.project_id === proj.id);
          const isTeam = proj.mode === "team";
          const mem = isTeam ? data.projectTeamMembers.find((m) => m.project_id === proj.id && m.student_id === me.id) : null;
          const team = mem ? data.projectTeams.find((t) => t.id === mem.team_id) : null;
          const resultOf = (c) => (isTeam
            ? (mem ? data.projectTeamResults.find((x) => x.team_id === mem.team_id && x.criterion_id === c.id) : null)
            : data.projectResults.find((x) => x.project_id === proj.id && x.student_id === me.id && x.criterion_id === c.id));
          return (
            <div>
              <h2>My Project</h2>
              <PeriodPicker period={period} setPeriod={setPeriod} />
              <div className="name" style={{ fontSize: 18 }}>{proj.name}</div>
              {isTeam && <div className="muted">{team ? `Team: ${team.name}` : "Todavía no tienes equipo asignado."}</div>}
              <div className="stats" style={{ marginTop: 10 }}><div className="stat"><b>{pp.value == null ? "Missing" : pp.value + "%"}</b><span>Final Score</span></div></div>
              <table><tbody>
                <tr><th>Criterion</th><th>Score</th><th>Descriptor</th></tr>
                {projCriteria.map((c) => {
                  const r = resultOf(c);
                  const band = r ? bandOf(c, r.value) : null;
                  return <tr key={c.id}><td>{c.name}</td><td>{r ? Number(r.value) + " / " + Number(c.max_points ?? 5) : <span className="muted">Not graded</span>}</td><td className="small">{band ? `${band.label ? band.label + ": " : ""}${band.descriptor}` : ""}</td></tr>;
                })}
              </tbody></table>
            </div>
          );
        })()}

        {tab === "sgrades" && (
          <div>
            <h2>My Grades</h2>
            <PeriodPicker period={period} setPeriod={setPeriod} />
            <div className="formula">{weightsText(gr)}</div>
            <table><tbody>
              <tr><th>Component</th><th>Value</th></tr>
              <tr><td>Attendance</td><td>{fmtPct(gr.attendance)}</td></tr>
              <tr><td>Tasks</td><td>{fmtPct(gr.tasks)}</td></tr>
              <tr><td>Exam</td><td>{fmtPct(gr.scores)}</td></tr>
              {gr.weights.lp > 0 && <tr><td>Language Portfolio</td><td>{fmtPct(gr.languagePortfolio)}</td></tr>}
              {gr.extras.filter((x) => x.weight > 0).map((x) => <tr key={x.id}><td>{x.name}</td><td>{fmtPct(x.value)}</td></tr>)}
              {gr.hasProject && <tr><td>Project</td><td>{gr.project == null ? "Missing" : gr.project + "%"}</td></tr>}
              <tr><td><b>Final Grade</b></td><td><b>{gr.final == null ? "Incomplete — some data missing" : gr.final + "%"}</b></td></tr>
            </tbody></table>
            {gr.final != null && <div className="stats" style={{ marginTop: 12 }}><div className="stat"><b>{medalIcon(gr.medal)}</b><span>{medalLabel(gr.medal)}</span></div></div>}
          </div>
        )}
      </main>
    </div>
  );
}
