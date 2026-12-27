import Lean.Elab.SyntheticMVars
import Lean.Meta.Check
import Lean.Util.Sorry
import Lean.Data.Json

open Lean Meta Elab Tactic

namespace AlphaProof

private def send (payload : Json) : TacticM Unit := do
  let out ← IO.getStdout
  out.putStrLn ("@proof " ++ payload.compress)
  out.flush

private def parseInput (category : Name) (source : String) : TacticM Syntax := do
  match Parser.runParserCategory (← getEnv) category source with
  | .ok stx => return stx
  | .error e => throwError "{e}"

private def startGoal (source : String) : TacticM Unit := do
  let stx ← parseInput `term source
  let ty ← Term.withoutErrToSorry <| Term.elabTermEnsuringType stx (some (mkSort .zero))
  Term.synthesizeSyntheticMVarsNoPostponing
  let ty ← instantiateMVars ty
  if ty.hasExprMVar || ty.hasSorry || !(← isProp ty) then
    throwError "Expected a complete proposition"
  let goal ← mkFreshExprMVar ty .syntheticOpaque
  setGoals [goal.mvarId!]

private def applyStep (source : String) : TacticM Unit := do
  let stx ← parseInput `tactic source
  let before ← getUnsolvedGoals
  Term.withoutErrToSorry <| withoutRecover <| evalTactic stx
  for g in before do
    g.withContext do
      let term ← instantiateMVars (mkMVar g)
      if term.hasSorry then throwError "Incomplete tactic"
      check term

-- Keep goals together when a later assignment could change another goal.
private def independent (g : MVarId) : TacticM Bool := g.withContext do
  if (← instantiateMVars (← g.getType)).hasExprMVar then return false
  for decl in ← getLCtx do
    if (← instantiateMVars decl.type).hasExprMVar then return false
    if let some val := decl.value? then
      if (← instantiateMVars val).hasExprMVar then return false
  return true

private def capture (states : Array Tactic.SavedState) :
    TacticM (Array Tactic.SavedState × Json) := do
  let goals ← getUnsolvedGoals
  let groups ← if goals.length > 1 && (← goals.allM independent) then
      pure (goals.map fun g => [g])
    else pure (if goals.isEmpty then [] else [goals])
  let mut saved := states
  let mut result := #[]
  for group in groups do
    setGoals group
    let parts ← group.mapM fun g => do pure (← Meta.ppGoal g).pretty
    result := result.push (Json.mkObj [("id", toJson saved.size),
      ("observation", toJson (String.intercalate "\n\n" parts))])
    saved := saved.push (← Tactic.saveState)
  return (saved, Json.mkObj [("states", Json.arr result)])

private def request (base : Tactic.SavedState) (states : Array Tactic.SavedState)
    (msg : Json) : TacticM (Array Tactic.SavedState × Json) := do
  if let .ok source := msg.getObjValAs? String "start" then
    base.restore
    startGoal source
    return ← capture #[]
  let .ok id := msg.getObjValAs? Nat "id" | throwError "Expected a state id"
  let some state := states[id]? | throwError "Unknown state"
  let .ok source := msg.getObjValAs? String "tactic" | throwError "Expected a tactic"
  state.restore
  applyStep source
  return ← capture states

def serve : TacticM Unit := do
  let base ← Tactic.saveState
  let stdin ← IO.getStdin
  let mut states := #[]
  send (Json.mkObj [("ready", toJson true)])
  repeat
    let line ← stdin.getLine
    if line.isEmpty then break
    -- Lean deliberately rethrows heartbeat and recursion limits in ordinary catches.
    -- A single expensive tactic should leave its siblings available to search.
    let (updated, reply) ← tryCatchRuntimeEx (do
        let .ok msg := Json.parse line | throwError "Expected a request"
        withCurrHeartbeats <| request base states msg)
      fun ex => do
        let message ← ex.toMessageData.toString
        base.restore
        return (states, Json.mkObj [("error", toJson message)])
    states := updated
    send reply
  base.restore

end AlphaProof

private def runSession : TermElabM Unit := do
  let goal ← mkFreshExprMVar (mkConst ``True)
  discard <| Tactic.run goal.mvarId! AlphaProof.serve

unsafe def main (args : List String) : IO Unit := do
  enableInitializersExecution
  let beats := (args.head?.bind String.toNat?).getD 400000
  let opts := ({} : Options).set `maxHeartbeats beats |>.set `autoImplicit false
  let imports := args.drop 1 |>.toArray.map fun name => { module := name.toName : Import }
  let env ← importModules imports opts (loadExts := true)
  let ctx : Core.Context := { fileName := "<session>", fileMap := default, options := opts, maxHeartbeats := beats * 1000 }
  (runSession.run'.run').toIO' ctx {env}
