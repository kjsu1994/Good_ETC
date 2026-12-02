/* =========================================================================
   Good ETC Studio OS — Local Ollama AI Chat Workspace
   Preserves ollama_chat_messages_v1 and renders Markdown responses safely.
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  UI.registerTool({
    id: "ollama",
    title: "Ollama 로컬 AI 채팅",
    shortTitle: "Ollama AI",
    subtitle: "로컬 PC에서 실행 중인 Ollama 모델과 대화 (히스토리 자동 저장)",
    group: "analysis",
    icon: "bot",
    keywords: ["ollama", "ai", "chat", "llm", "챗봇"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div>로컬 PC에 <strong>Ollama</strong>가 실행 중이어야 합니다(기본 <code>http://localhost:11434</code>). 외부 도메인에서 호출 시 <code>OLLAMA_ORIGINS=*</code> 설정이 필요할 수 있습니다.</div>",
        })}
        <div class="pane-box" style="flex:1;">
          <div class="form-grid-2">
            <input id="ol-endpoint" class="field is-mono" value="http://localhost:11434/api/chat" placeholder="Ollama API URL" />
            <div style="display:flex;gap:6px;">
              <input id="ol-model" class="field is-mono" value="llama3.2" placeholder="모델명 (예: llama3.2, qwen2.5)" />
              <button type="button" class="btn btn-sm btn-danger" id="btn-ol-clear">대화 비우기</button>
            </div>
          </div>
          <div id="ol-feed" class="chat-feed" style="min-height:320px;"></div>
          <div style="display:flex;gap:8px;align-items:flex-end;">
            <textarea id="ol-input" class="field" style="min-height:56px;max-height:140px;" placeholder="질문을 입력하세요 (Enter 전송, Shift+Enter 줄바꿈)"></textarea>
            <button type="button" class="btn btn-primary" id="btn-ol-send" style="height:56px;">${Icons.svg("send", "svg-ic-sm")} 전송</button>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const endpointEl = root.querySelector("#ol-endpoint");
      const modelEl = root.querySelector("#ol-model");
      const feedEl = root.querySelector("#ol-feed");
      const inputEl = root.querySelector("#ol-input");
      const sendBtn = root.querySelector("#btn-ol-send");

      function loadMsgs() {
        const list = App.storage.getJson(App.STORAGE_KEYS.ollamaMessages, []);
        return Array.isArray(list) ? list : [];
      }

      function saveMsgs(list) {
        App.storage.setJson(App.STORAGE_KEYS.ollamaMessages, list.slice(-40));
      }

      function renderFeed() {
        const msgs = loadMsgs();
        if (!msgs.length) {
          feedEl.innerHTML = `<div class="todo-empty">Ollama 로컬 AI와 대화를 시작해보세요.</div>`;
          return;
        }
        const renderMd = window.GoodEtcMarkdown?.renderMarkdownHtml;
        feedEl.innerHTML = msgs
          .map((m) => {
            const isUser = m.role === "user";
            const body =
              !isUser && typeof renderMd === "function"
                ? renderMd(m.content || "")
                : App.escapeHtml(m.content || "").replace(/\n/g, "<br>");
            return `<div class="chat-msg ${isUser ? "is-user" : ""}"><div class="chat-bubble">${body}</div></div>`;
          })
          .join("");
        feedEl.scrollTop = feedEl.scrollHeight;
      }

      async function send() {
        const text = inputEl.value.trim();
        if (!text) return;
        const msgs = loadMsgs();
        msgs.push({ role: "user", content: text });
        saveMsgs(msgs);
        inputEl.value = "";
        renderFeed();

        sendBtn.disabled = true;
        try {
          const res = await fetch(endpointEl.value.trim(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              model: modelEl.value.trim() || "llama3.2",
              messages: msgs.slice(-12),
              stream: false,
            }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          const reply =
            data.message?.content ||
            data.response ||
            "(응답 내용이 비어 있습니다)";
          msgs.push({ role: "assistant", content: reply });
          saveMsgs(msgs);
          renderFeed();
        } catch (err) {
          msgs.push({
            role: "assistant",
            content: `연결 오류: ${err.message}\nOllama가 실행 중인지(http://localhost:11434)와 모델 이름을 확인해주세요.`,
          });
          saveMsgs(msgs);
          renderFeed();
        } finally {
          sendBtn.disabled = false;
          inputEl.focus();
        }
      }

      sendBtn.onclick = send;
      inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          send();
        }
      });
      root.querySelector("#btn-ol-clear").onclick = async () => {
        const ok = await UI.showConfirm(
          "대화 기록 삭제",
          "저장된 Ollama 대화 기록을 모두 비울까요?",
          {
            danger: true,
            okText: "비우기",
          },
        );
        if (!ok) return;
        saveMsgs([]);
        renderFeed();
      };

      renderFeed();
    },
  });
})();
