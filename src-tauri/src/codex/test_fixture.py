# Synthetic, local-only Codex App Server. This script never opens sockets.
import json
import os
import sys
import time
from pathlib import Path

assert "OPENAI_API_KEY" not in os.environ and "OPENROUTER_API_KEY" not in os.environ
assert "CODEX_AUTH_TOKEN" not in os.environ and "OPENAI_BASE_URL" not in os.environ
assert sys.argv[1:5] == ["app-server", "--listen", "stdio://", "--strict-config"]
args = set(sys.argv[5:])
assert 'forced_login_method="chatgpt"' in args and 'model_provider="openai"' in args
assert 'cli_auth_credentials_store="ephemeral"' in args and 'mcp_servers={}' in args
assert 'features.shell_tool=false' in args and 'features.apps=false' in args
assert os.path.dirname(os.environ["CODEX_HOME"]) == os.environ["HOME"]
assert os.path.basename(os.getcwd()) == "workspace"

read_count = 0
approval = {}
stop_requested = False
work_mode = MODE.startswith("work-")

def send(value):
    print(json.dumps(value), flush=True)

def result(request, value):
    send({"id":request["id"],"result":value})

def note(name, value):
    send({"method":name,"params":value})

def answer(text, thread="th-demo", turn="turn-demo"):
    note("item/agentMessage/delta",{"threadId":thread,"turnId":turn,"itemId":"synthetic-answer","delta":text})

def complete(status="completed"):
    note("turn/completed",{"threadId":"th-demo","turn":{"id":"turn-demo","status":status,
        "items":[{"id":"synthetic-answer","type":"agentMessage","text":"Validated with mock"}]}})

def work_item(proposal, *, identifier="proposal", phase="final_answer", **extra):
    return {"type":"agentMessage","id":identifier,"phase":phase,"text":json.dumps(proposal),**extra}

def work_complete(status, items):
    note("turn/completed",{"threadId":"th-demo","turn":{"id":"turn-demo","status":status,"items":items}})

def work_note(item, *, method="item/completed", thread="th-demo", turn="turn-demo"):
    note(method,{"threadId":thread,"turnId":turn,"item":item})

def start_work(request, params):
    assert set(params) == {
        "threadId","model","approvalPolicy","environments","sandboxPolicy","input",
        "outputSchema","serviceTierForTurn",
    }
    assert params["serviceTierForTurn"] == "default"
    assert params["outputSchema"] == {
        "type": "object",
        "properties": {
            "decision": {"type":"string","enum":["replace","no_change"]},
            "summary": {"type":"string"},
            "replacement": {"type":"string"},
        },
        "required":["decision","summary","replacement"],"additionalProperties":False,
    }
    expected = {"question":"Correct only the synthetic target", "scope":"document","text":"Synthetic document only"}
    if MODE in ("work-selection","work-empty-selection"):
        expected.update(scope="selection", text="Synthetic selected fragment")
    assert json.loads(params["input"][0]["text"]) == expected
    if MODE == "work-provider-error":
        send({"id":request["id"],"error":{"code":-32300,"message":"MOCK SECRET WORK DIAGNOSTIC"}})
        return
    # An early completion for another turn and a streaming fragment must not
    # affect the bound structured proposal or appear as frontend chat chunks.
    proposal = {"decision":"replace","summary":"Synthetic Work summary","replacement":"Synthetic new text"}
    wrong = {**proposal,"replacement":"STALE DO NOT USE"}
    work_note(work_item(wrong, identifier="stale"), turn="some-other-turn")
    answer("SENSITIVE RAW JSON MUST NOT STREAM")
    if MODE == "work-invalid":
        proposal["path"] = "/synthetic/untrusted"
    elif MODE == "work-no-change":
        proposal.update(decision="no_change",replacement="")
    elif MODE == "work-empty-selection":
        proposal["replacement"] = ""
    elif MODE == "work-large-response":
        proposal["replacement"] = "ё"*120000+"x"  # 240,001 UTF-8 bytes
    terminal = work_item(proposal)
    if MODE == "work-hidden":
        terminal["moderation"] = {"moderated":True,"display":{"mode":"hide"}}
    if MODE == "work-partial":
        terminal["phase"] = "partial_answer"
    if MODE == "work-legacy":
        terminal.pop("phase")
    work_note(work_item(wrong, identifier="commentary", phase="commentary"))
    work_note(terminal) # deliver terminal item *before* turn/start acknowledgement
    result(request, {"turn":{"id":"turn-demo","status":"inProgress","items":[]}})
    if MODE in ("work-stop","work-gated"):
        # The reply to a harmless unknown request is an ordering barrier. When
        # it arrives, the Rust receiver knows the exact turn ID and has the
        # completed text item, but no turn/completed yet.
        send({"id":"work-barrier","method":"fixture/probe","params":{}})
    elif MODE == "work-approval":
        send({"id":"work-approval","method":"item/fileChange/requestApproval","params":{"synthetic":"MOCK SECRET"}})
    elif MODE == "work-tool":
        work_note({"type":"commandExecution","id":"forbidden","command":"synthetic"},method="item/started")
    else:
        work_complete("completed",[terminal])

for line in sys.stdin:
    request = json.loads(line)
    cmd, p = request.get("method"), request.get("params",{})
    if cmd == "initialize":
        assert p["clientInfo"]["name"] == "instant-tex"
        result(request, {"codexHome":os.environ["CODEX_HOME"],"platformOs":"linux","userAgent":"instant-tex/0.178.0 (Linux)"})
    elif cmd == "initialized":
        continue
    elif cmd == "account/login/start":
        assert p == {"type":"chatgptDeviceCode"}
        result(request, {"type":"chatgptDeviceCode","loginId":"device-login",
            "verificationUrl":"https://wrong.example/" if MODE == "wrong-url" else "https://auth.openai.com/codex/device",
            "userCode":"FAKE-CODE"})
        if MODE not in ("wait-for-login-cancel","wrong-url"):
            note("account/login/completed",{"loginId":"unrelated","success":False,"error":"MOCK SECRET"})
            if MODE=="writes-auth":
                with open(os.path.join(os.environ["CODEX_HOME"],"auth.json"),"w") as f: f.write("synthetic only")
            note("account/login/completed",{"loginId":"device-login",
                "success":MODE!="device-reject","error":"MOCK SECRET AUTH FAILURE" if MODE=="device-reject" else None})
    elif cmd == "account/login/cancel":
        assert p == {"loginId":"device-login"}
        # A delayed successful completion after explicit cancel must not re-enable this login.
        note("account/login/completed",{"loginId":"device-login","success":True,"error":None})
        result(request, {"status":"canceled"})
    elif cmd == "account/read":
        assert p == {"refreshToken":False}
        read_count+=1
        account="apiKey" if MODE=="api-key" or (MODE in ("account-change","work-account-change") and read_count>1) else "chatgpt"
        value = None if MODE == "slow-account" and read_count == 1 else {"type":account,"email":"synthetic@example.invalid","planType":"plus"}
        snapshot={"requiresOpenaiAuth":True,"account":value,"userId":None if MODE=="work-email-only" else "user-mock"}
        if MODE.startswith("work-workspace-"):
            snapshot["workspaceRouting"]={"chatgptAccountId":"workspace-a","backendOrigin":"https://chatgpt.com","accountRoutingOverride":"NO_CONSTRAINT"}
            if read_count>1:
                if MODE=="work-workspace-changed": snapshot["workspaceRouting"]["chatgptAccountId"]="workspace-b"
                if MODE=="work-workspace-missing": snapshot["workspaceRouting"]=None
                if MODE=="work-workspace-malformed": snapshot["workspaceRouting"].pop("chatgptAccountId")
        result(request, snapshot)
    elif cmd == "model/list":
        assert p == {"modelProvider":"openai","includeHidden":False,"limit":80}
        result(request, {"data":[
            {"model":"mock-codex","displayName":"Synthetic Codex","hidden":False},
            {"model":"mock-hidden","displayName":"Hidden","hidden":True},
            {"model":"vendor/unsafe","displayName":"not a native model","hidden":False},
            {"model":"mock-codex","displayName":"Duplicate","hidden":False},
        ],"nextCursor":None})
    elif cmd == "thread/start":
        assert not MODE.startswith("work-workspace-"), "Prompt must not be initiated after a route change"
        assert MODE not in ("account-change","work-account-change","api-key","device-reject","wrong-url","writes-auth","wait-for-login-cancel")
        assert p["model"]=="mock-codex" and p["modelProvider"]=="openai" and p["allowProviderModelFallback"] is False
        assert p["approvalPolicy"]=="never" and p["sandbox"]=="read-only" and p["ephemeral"] is True and p["environments"]==[]
        assert "document" not in p and "input" not in p and "dynamicTools" not in p
        if work_mode:
            assert "Scope selection" in p["developerInstructions"] and "предлож" in p["developerInstructions"]
        result(request,{"model":"injected-model" if MODE=="other-model" else "mock-codex",
            "modelProvider":"openrouter" if MODE=="other-provider" else "openai",
            "approvalPolicy":"never","sandbox":{"type":"readOnly","networkAccess":False},
            "instructionSources":[],"thread":{"id":"th-demo","ephemeral":True,"environments":[]}})
    elif cmd == "turn/start":
        assert MODE not in ("other-provider","other-model")
        assert p["threadId"]=="th-demo" and p["model"]=="mock-codex" and p["environments"]==[]
        assert p["approvalPolicy"]=="never" and p["sandboxPolicy"]=={"type":"readOnly","networkAccess":False}
        assert len(p["input"])==1 and p["input"][0]["type"]=="text" and p["input"][0]["text_elements"]==[]
        if work_mode:
            start_work(request,p)
            continue
        assert "outputSchema" not in p
        expected={"context":"Synthetic TeX only","selection":"","question":"2+2?","history":[]}
        if MODE=="selection":
            expected.update(context="",selection="Synthetic selected fragment")
        assert json.loads(p["input"][0]["text"]) == expected
        if MODE=="start-error":
            send({"id":request["id"],"error":{"code":-32300,"message":"MOCK SECRET PROVIDER DIAGNOSTIC"}})
            continue
        answer("STALE", thread="wrong-thread")
        answer("Validated", turn="wrong-turn")
        answer("Validated")
        result(request, {"turn":{"id":"turn-demo","status":"inProgress","items":[]}})
        if MODE=="stop" or MODE=="stop-no-ack":
            continue
        for key,method in [
            ("command","item/commandExecution/requestApproval"),
            ("file","item/fileChange/requestApproval"),
            ("perms","item/permissions/requestApproval"),
            ("tokens","account/chatgptAuthTokens/refresh"),
        ]:
            send({"id":key,"method":method,"params":{"synthetic":"MOCK SECRET TOOL DETAILS"}})
    elif cmd == "turn/interrupt":
        assert MODE in ("stop","stop-no-ack","work-stop","work-approval","work-tool")
        assert not stop_requested
        stop_requested=True
        assert p=={"threadId":"th-demo","turnId":"turn-demo"}
        if MODE=="stop-no-ack": continue
        if work_mode:
            if MODE == "work-approval":
                assert approval["work-approval"]["result"] == {"decision":"decline"}
            result(request,{})
            late = work_item({"decision":"replace","summary":"LATE","replacement":"DO NOT APPLY"})
            work_note(late)
            # Even a successful late completion must not resurrect a cancelled edit.
            work_complete("completed",[late])
            continue
        answer("DEFERRED AFTER CANCELLATION")
        result(request,{})
        complete("interrupted")
    elif cmd == "thread/unsubscribe":
        assert p=={"threadId":"th-demo"}
        result(request,{"status":"notSubscribed"})
    elif cmd is None:
        approval[request["id"]]=request
        if work_mode:
            if request["id"] == "work-barrier":
                assert request["error"]["code"] == -32601
                Path(__file__+".ready").touch()
                if MODE == "work-gated":
                    end=time.monotonic()+5
                    while not Path(__file__+".go").exists():
                        assert time.monotonic() < end, "Rust test did not release fixture"
                        time.sleep(.01)
                    work_complete("completed",[])
            continue
        if len(approval)==4:
            for key in ("command","file"): assert approval[key]["result"]=={"decision":"decline"}
            assert approval["perms"]["result"]=={"permissions":{},"scope":"turn"}
            assert approval["tokens"]["error"]["code"]==-32601
            answer(" with mock")
            complete()
            approval.clear()
    else:
        raise AssertionError(cmd)
