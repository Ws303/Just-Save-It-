/**
 * 18 AI · เชื่อมต่อ AI Screen
 * Matches Figma section 119:359 (OpenAI, Anthropic, Google Gemini, Custom Endpoint + Keyless, + Built-in Tier 1)
 * Maps directly to backend/Ai/router.py X-AI-* headers & SummarizeRequest schema.
 */
import { icons, escHtml } from "../components/icons.js";
import { AI_PROVIDER_PRESETS } from "../data/seed.js";
import { pickLang, t } from "../i18n/index.js";
import { renderBottomNav } from "./common.js";

export function renderAiPanelBody(state) {
  const cfg = state.data.aiConfig;
  const preset = AI_PROVIDER_PRESETS.find((p) => p.id === cfg.provider) || AI_PROVIDER_PRESETS[0];
  const isCustom = preset.backendProvider === "custom";
  const isBuiltIn = preset.backendProvider === "built-in";
  const openMenu = state.ui.aiDropdown;
  const selectedModel = cfg.model || "";
  const quotaTotal = Math.max(1, Number(state.data.freeQuotaTotal ?? state.data.freeQuotaLimit ?? 50));
  const quotaRemaining = Math.max(0, Number(state.data.freeQuotaRemaining ?? quotaTotal));
  const quotaPct = Math.min(100, Math.max(0, Math.round((quotaRemaining / quotaTotal) * 100)));

  return `
        <div class="ai-header-row">
          <div class="ai-icon-tile">${icons.bot(22)}</div>
          <h1 class="page-heading">${escHtml(t("connectAi"))}</h1>
        </div>
        <p style="margin:0;font-size:14px;color:var(--ink-secondary);">
          ${escHtml(pickLang("เชื่อมต่อ Sherlink กับบริการ AI ที่คุณต้องการ", "Connect Sherlink to your preferred AI provider"))} (${escHtml(pickLang(preset.description, preset.descriptionEn || preset.description))})
        </p>

        <!-- Provider Dropdown (119:683) -->
        <div class="field-group">
          <label class="field-label">${escHtml(pickLang("ผู้ให้บริการ AI", "AI provider"))}</label>
          <button type="button" class="select-trigger" data-toggle-ai-dropdown="provider">
            <span>${escHtml(cfg.provider)}</span>
            ${icons.chevronDown(18)}
          </button>
          ${
            openMenu === "provider"
              ? `
            <div class="dropdown-popover">
              ${AI_PROVIDER_PRESETS.map(
                (p) => `
                <button type="button" class="dropdown-option ${cfg.provider === p.id ? "active" : ""}" data-select-ai-provider="${escHtml(p.id)}">
                  <span>${escHtml(p.id)}</span>
                  <span class="tiny-hint">${escHtml(p.backendProvider)}</span>
                </button>`
              ).join("")}
            </div>`
              : ""
          }
        </div>

        <!-- Model Dropdown (119:694..715) -->
        <div class="field-group">
          <label class="field-label">${escHtml(pickLang("โมเดล", "Model"))}</label>
          <button type="button" class="select-trigger" data-toggle-ai-dropdown="model">
            <span style="color:${selectedModel ? "var(--ink-primary)" : "var(--ink-secondary)"};">
              ${escHtml(selectedModel || pickLang("เลือกโมเดล", "Select model"))}
            </span>
            ${icons.chevronDown(18)}
          </button>
          ${
            openMenu === "model"
              ? `
            <div class="dropdown-popover">
              ${preset.models
                .map(
                  (m) => `
                <button type="button" class="dropdown-option ${selectedModel === m ? "active" : ""}" data-select-ai-model="${escHtml(m)}">
                  <span>${escHtml(m)}</span>
                </button>`
                )
                .join("")}
            </div>`
              : ""
          }
          ${
            isCustom
              ? `<input
                   class="field-input"
                   type="text"
                   style="margin-top:8px;"
                   value="${escHtml(cfg.model || "")}"
                   placeholder="${escHtml(pickLang("ระบุชื่อโมเดล เช่น llama3.2", "Enter model name, e.g. llama3.2"))}"
                   data-bind-ai-model="1"
                 />`
              : ""
          }
        </div>

        ${
          isCustom
            ? `
          <div class="field-group">
            <label class="field-label">Endpoint</label>
            <input
              class="field-input"
              type="url"
              value="${escHtml(cfg.endpointUrl)}"
              placeholder="https://api.example.com/v1"
              data-bind-ai-endpoint="1"
            />
          </div>

          <div class="keyless-box" data-toggle-ai-keyless="1">
            <div class="keyless-checkbox ${cfg.keyless ? "checked" : ""}">
              ${cfg.keyless ? icons.check(14) : ""}
            </div>
            <div>
              <div style="font-size:14px;font-weight:700;color:var(--ink-primary);">Keyless</div>
              <div class="tiny-hint">${escHtml(pickLang("Endpoint นี้ไม่ต้องใช้ API Key", "This endpoint does not require an API key"))}</div>
            </div>
          </div>`
            : ""
        }

        ${
          !isBuiltIn
            ? `
          <div class="field-group">
            <label class="field-label">API Key</label>
            <input
              class="field-input"
              type="password"
              value="${escHtml(isCustom && cfg.keyless ? "" : cfg.apiKey)}"
              placeholder="${escHtml(isCustom && cfg.keyless ? pickLang("ไม่จำเป็นสำหรับโหมด Keyless", "Not required in Keyless mode") : pickLang("กรอก API Key ของคุณ", "Enter your API key"))}"
              ${isCustom && cfg.keyless ? "disabled" : ""}
              data-bind-ai-key="1"
            />
          </div>`
            : `
          <div class="ai-summary-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <strong style="font-size:13px;">${escHtml(t("builtInFreeTier"))}</strong>
              <span style="font-size:12px;font-weight:700;color:var(--theme-accent-text);">${escHtml(t("usesLeft", { rem: quotaRemaining, total: quotaTotal }))}</span>
            </div>
            <div style="height:6px;border-radius:999px;background:var(--theme-soft);margin-top:8px;overflow:hidden;">
              <div style="height:100%;width:${quotaPct}%;background:var(--theme-accent);border-radius:inherit;"></div>
            </div>
            <p class="tiny-hint" style="margin:6px 0 0;">
              ${escHtml(pickLang("ใช้งานโมเดลฟรีจากเซิร์ฟเวอร์โดยไม่ต้องกรอก API Key ส่วนตัว (หรือเลือกผู้ให้บริการ BYOK ด้านบนเพื่อไม่จำกัดโควตา)", "Use free server-hosted AI without your own API key, or choose a BYOK provider above for unlimited usage."))}
            </p>
          </div>`
        }

        <button type="button" class="btn-accent-pill full48" data-save-ai-config="1" ${state.ui.aiTesting ? "disabled" : ""}>
          ${state.ui.aiTesting ? escHtml(pickLang("กำลังทดสอบการเชื่อมต่อ...", "Testing connection...")) : escHtml(t("connectAndTest"))}
        </button>
        ${
          !isBuiltIn && !isCustom
            ? `<p class="tiny-hint" style="margin:0;">${escHtml(pickLang("การทดสอบสำหรับ BYOK จะเรียกโมเดล 1 ครั้งสั้น ๆ เพื่อตรวจสอบ Key (อาจมีค่าใช้จ่ายเล็กน้อยจากผู้ให้บริการ)", "Testing a BYOK key sends a brief verification request to the provider (standard token fees may apply)."))}</p>`
            : ""
        }

        ${
          cfg.lastTestedAt
            ? `
          <div class="settings-card" style="padding:10px 12px;border-color:${cfg.connected ? "var(--border-success-soft)" : "var(--border-danger-soft)"};background:${cfg.connected ? "var(--bg-success-soft)" : "var(--bg-danger-soft)"};">
            <strong style="font-size:12.5px;color:${cfg.connected ? "var(--ink-success)" : "var(--ink-danger)"};display:flex;align-items:center;gap:6px;">
              ${cfg.connected ? `${icons.check(15)}<span>${escHtml(pickLang("เชื่อมต่อ AI พร้อมใช้งาน", "AI connected and ready"))}</span>` : `${icons.alertTriangle(15)}<span>${escHtml(cfg.lastTestError || pickLang("ทดสอบการเชื่อมต่อไม่สำเร็จ", "Connection test failed"))}</span>`}
            </strong>
          </div>`
            : ""
        }

        <button
          type="button"
          class="settings-row"
          style="border:1px solid var(--border-card);border-radius:14px;padding:12px 14px;"
          ${state.ui.viewportMode === "web" ? `data-pc-section="security"` : `data-go-screen="security"`}
        >
          <div>
            <div style="font-size:14px;font-weight:700;color:var(--ink-primary);">${escHtml(pickLang("เชื่อมต่อ AI ภายนอก (MCP Tokens)", "External AI Integrations (MCP Tokens)"))}</div>
            <div class="tiny-hint">${escHtml(pickLang("สร้างหรือจัดการ Token สำหรับ Claude Desktop / Cursor", "Create or manage access tokens for Claude Desktop / Cursor"))}</div>
          </div>
          ${icons.chevronRight(16)}
        </button>
  `;
}

export function renderAiScreen(state) {
  return `
    <div class="screen-scroll with-nav-pad">
      <div class="app-pad" style="display:flex;flex-direction:column;gap:14px;padding-top:20px;">
        ${renderAiPanelBody(state)}
      </div>

      ${renderBottomNav("ai")}
    </div>
  `;
}
