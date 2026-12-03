import CapWrap from "./CapWrap";
import { useEffect, useRef, useState } from "react";
import { useData } from "../context/DataContext";
import { scoresApi, examConfigApi } from "../lib/api";
import { SKILLS } from "../lib/constants";
import { scoresDetail, examSetup, examColumns } from "../lib/calc";
import { saveDraft, loadDraft, clearDraft } from "../lib/draftStorage";
import GroupPeriodPicker from "./GroupPeriodPicker";

function round1(n) { return Math.round(n * 10) / 10; }

export default function Scores({ ui, setUi }) {
  const { students, scores, examConfig, refreshScores } = useData();
  const g = ui.group, p = ui.period;
  const list = students.filter((s) => s.group_name === g);
  const draftKey = `exam:${g}:${p}`;
  const setup = examSetup(examConfig, g, p);
  const cols = examColumns(setup);
  const colsKey = cols.join("|");

  // pending[studentId][skill] = value (0-100) or "" for not evaluated
  const [pending, setPending] = useState({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  // What's actually saved right now — used at save time so we only send
  // cells that truly changed, instead of one request per untouched cell.
  const baselineRef = useRef({});

  useEffect(() => {
    const baseline = {};
    list.forEach((s) => {
      const detail = scoresDetail(scores, s.id, g, p);
      baseline[s.id] = {};
      cols.forEach((sk) => { baseline[s.id][sk] = detail[sk] == null ? "" : detail[sk]; });
    });
    baselineRef.current = baseline;
    const draft = loadDraft(draftKey);
    if (draft) {
      const merged = {};
      list.forEach((s) => { merged[s.id] = { ...baseline[s.id], ...(draft[s.id] || {}) }; });
      setPending(merged);
      setDirty(true);
      setMsg({ type: "warn", text: "Se recuperó un borrador sin guardar de esta sesión anterior." });
    } else {
      setPending(baseline);
      setDirty(false);
      setMsg(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, p, scores, students, colsKey]);

  useEffect(() => {
    function handler(e) { if (dirty) { e.preventDefault(); e.returnValue = ""; } }
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  function setLocal(studentId, skill, value) {
    setPending((prev) => {
      const next = { ...prev, [studentId]: { ...prev[studentId], [skill]: value } };
      saveDraft(draftKey, next);
      return next;
    });
    setDirty(true);
  }
  function liveAvg(studentId) {
    const map = pending[studentId] || {};
    const vals = cols.map((sk) => map[sk]).filter((v) => v !== "" && v != null).map(Number);
    if (!vals.length) return null;
    return round1(vals.reduce((a, b) => a + b, 0) / vals.length);
  }
  async function saveSetup(mode, skills) {
    if (mode === "skills" && !skills.length) { setMsg({ type: "err", text: "Elige al menos una habilidad." }); return; }
    try {
      await examConfigApi.save(g, p, mode, skills);
      await refreshScores();
    } catch (e) {
      setMsg({ type: "err", text: "No se pudo guardar la configuración: ejecuta primero migration_010_exam_setup.sql en Supabase. (" + e.message + ")" });
    }
  }
  function toggleSkill(sk) {
    const next = setup.skills.includes(sk) ? setup.skills.filter((x) => x !== sk) : SKILLS.filter((x) => x === sk || setup.skills.includes(x));
    saveSetup("skills", next);
  }
  async function save() {
    setSaving(true);
    setMsg(null);
    const rows = [];
    Object.entries(pending).forEach(([studentId, bySkill]) => {
      Object.entries(bySkill).filter(([skill]) => cols.includes(skill)).forEach(([skill, value]) => {
        const before = (baselineRef.current[studentId] || {})[skill] ?? "";
        if (value !== before) rows.push({ student_id: studentId, group_name: g, period: p, skill, value: value === "" ? null : value });
      });
    });
    if (!rows.length) {
      clearDraft(draftKey);
      setMsg({ type: "ok", text: "No había cambios nuevos que guardar." });
      setDirty(false);
      setSaving(false);
      return;
    }
    try {
      await scoresApi.bulkSetScores(rows);
      clearDraft(draftKey);
      setMsg({ type: "ok", text: "Exam guardado." });
      setDirty(false);
      refreshScores();
    } catch (e) {
      setMsg({ type: "err", text: e.message });
    }
    setSaving(false);
  }

  return (
    <div>
      <h2>Exam</h2>
      <GroupPeriodPicker ui={ui} setUi={setUi} />
      <div className="section" style={{ marginTop: 10, paddingTop: 10 }}>
        <b>Configuración del examen · {g} · {p}</b>
        <div className="row" style={{ marginTop: 8, marginBottom: 6 }}>
          <label><input type="radio" checked={setup.mode === "skills"} onChange={() => saveSetup("skills", setup.skills)} /> Por habilidades</label>
          <label><input type="radio" checked={setup.mode === "overall"} onChange={() => saveSetup("overall", setup.skills)} /> Solo calificación general</label>
        </div>
        {setup.mode === "skills" && (
          <div className="row" style={{ marginBottom: 0 }}>
            {SKILLS.map((sk) => (
              <label key={sk}><input type="checkbox" checked={setup.skills.includes(sk)} onChange={() => toggleSkill(sk)} /> {sk}</label>
            ))}
          </div>
        )}
        <div className="small" style={{ marginTop: 6 }}>Se guarda al instante. Las calificaciones ya capturadas de habilidades que quites no se borran, solo dejan de contar.</div>
      </div>
      <div className="row">
        <div className="formula" style={{ flex: 1, marginBottom: 0 }}>
          {setup.mode === "overall"
            ? "Exam % = la calificación general capturada (0–100). Vacío = sin evaluar, nunca cuenta como 0."
            : "Overall Average = mean of the selected skills that HAVE been entered. Unevaluated skills are excluded, never counted as 0."}
        </div>
        <button className="primary" disabled={!dirty || saving} onClick={save}>
          {saving ? "Guardando…" : "💾 Guardar exam"}
        </button>
      </div>
      {dirty && <div className="banner warn">Tienes cambios sin guardar en esta pantalla.</div>}
      {msg && <div className={"banner " + msg.type}>{msg.text}</div>}
      {!list.length ? (
        <div className="empty"><h3>No students in {g}</h3>Add students on the Students tab first.</div>
      ) : (
        <CapWrap>
          <table>
            <tbody>
              <tr><th className="stickyCol">Student</th>{cols.map((s) => <th key={s}>{s === "Overall" ? "Exam grade" : s}</th>)}{setup.mode === "skills" && <th>Overall Avg</th>}<th>Status</th></tr>
              {list.map((s) => {
                const map = pending[s.id] || {};
                const avg = liveAvg(s.id);
                const missing = cols.filter((sk) => map[sk] === "" || map[sk] == null);
                return (
                  <tr key={s.id}>
                    <td className="stickyCol">{s.name}</td>
                    {cols.map((sk) => (
                      <td key={sk}>
                        <input
                          type="number" min="0" max="100" style={{ maxWidth: 70 }} placeholder="—"
                          value={map[sk] ?? ""}
                          onChange={(e) => setLocal(s.id, sk, e.target.value)}
                        />
                      </td>
                    ))}
                    {setup.mode === "skills" && <td><b>{avg == null ? "—" : avg + "%"}</b></td>}
                    <td className="muted">{missing.length ? `${missing.length} not evaluated` : "complete"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CapWrap>
      )}
    </div>
  );
}
