        /* ----------------------------------------------------------------------
           1. CONSTANTES E ESTRUTURA DO QUADRO (4 COLUNAS x 12 LINHAS)
           ---------------------------------------------------------------------- */
        /* ======================================================================
           PORT PARA FIREBASE (MULTIUSUÁRIO) — a partir do original V5.8.10
           ----------------------------------------------------------------------
           O que mudou em relação ao arquivo original enviado pelo usuário:
           - A senha de autorização NÃO está mais no código (era um literal no
             arquivo). Ela é definida no primeiro uso de uma ação protegida e
             guardada no Firebase só como hash PBKDF2 (meta/admin).
           - NÃO existe mais botão de salvar em arquivo: nenhum dado é gravado em HTML
             e nada é baixado como cópia do painel. O Firebase Realtime
             Database é a única fonte de verdade; as alterações aparecem para
             toda a equipe em tempo real (listeners em firebase-bridge.js).
           - O que era localStorage compartilhado (post-its, interdições,
             tipos de forno, cronograma, auditoria, configurações da equipe)
             agora vive no nó "panel" do banco. Só ficam neste navegador:
             URL do Power Automate (pode conter token), e-mail padrão,
             envio automático e o nome do operador.
           - Backups automáticos em IndexedDB foram removidos: cada alteração
             já é salva no Firebase na hora. O pacote JSON (exportar/importar)
             continua disponível sob demanda em Dados & Auditoria.
           ====================================================================== */

        // ---- Firebase: ponte para firebase-bridge.js (módulo ES) --------------
        // window.FB é criado pelo bridge (SDK v10 + Auth anônimo). window.FBReady
        // é uma Promise criada no index.html e resolvida pelo bridge após o
        // primeiro snapshot do nó "panel". window.__cloud guarda esse snapshot.
        function fbReady() { return window.FBReady || Promise.reject(new Error('firebase-bridge.js não carregou.')); }
        function cloudMap(list) { const m = {}; (list || []).forEach(n => { if (n && n.id) m[n.id] = n; }); return m; }
        function cloudWrite(path, value) {
            if (!window.FB) { showToast('⚠️ Ainda conectando ao Firebase. Tente novamente em instantes.'); return Promise.resolve(false); }
            return window.FB.write(path, value).catch(e => {
                console.warn('Falha ao salvar no Firebase:', e);
                showToast('⚠️ Não foi possível salvar no Firebase: ' + (e.message || 'erro de rede') + '.');
                return false;
            });
        }
        // Aplica um snapshot do nó "panel" às variáveis em memória e redesenha.
        function applyCloudSnapshot(cloud) {
            window.__cloud = cloud || {};
            const c = window.__cloud;
            notes = normalizeNotesList(Array.isArray(c.notes) ? c.notes : []);
            productionItems = normalizeExtraItemList(Array.isArray(c.production) ? c.production : [], 'production');
            communicationItems = normalizeExtraItemList(Array.isArray(c.communications) ? c.communications : [], 'communications');
            restrictedFurnaceStates = sanitizeRestrictedStateMap(c.restrictions || {}, '1970-01-01T00:00:00.000Z');
            syncRestrictedFurnaceList();
            furnaceTypes = mergeFurnaceTypeMaps(DEFAULT_FURNACE_TYPE_LABELS, c.furnaceTypes || {});
            dischargeSchedule = normalizeDischargeSchedule(c.discharge || { version: 1, updatedAt: '', months: {} });
            if (!dischargeScheduleSelectedDate) dischargeScheduleSelectedDate = getTodayISO();
            emailConfig = { to: String(c.emailConfig?.to || ''), cc: String(c.emailConfig?.cc || '') };
            const shared = c.settings || {};
            dischargeCellAlertEnabled = shared.dischargeAlert !== false;
            const prevLocal = automationConfig || getDefaultAutomationConfig();
            automationConfig = sanitizeAutomationConfig({
                deadlineDays: shared.deadlineDays,
                webhookUrl: prevLocal.webhookUrl || '',
                fallbackEmail: prevLocal.fallbackEmail || '',
                autoSendOnLoad: Boolean(prevLocal.autoSendOnLoad),
                areas: Array.isArray(shared.areas) && shared.areas.length ? shared.areas : prevLocal.areas
            });
            if (shared.defaultShift) governanceSettings = { ...governanceSettings, defaultShift: normalizeTurma(shared.defaultShift, 'TURMA A') };
            if (Array.isArray(c.audit)) auditLog = c.audit.filter(e => e && e.id && e.at).slice(-2500);
            auditBaseline = { notes: safeClone(notes), productionItems: safeClone(productionItems), communicationItems: safeClone(communicationItems) };
            window.__cloudUpdatedAt = Date.now();
            renderBoard();
            renderExtraBoards();
            if (document.getElementById('dashboardModal')?.classList.contains('open')) renderDashboard();
        }
        window.__applyCloudSnapshot = applyCloudSnapshot;
        // Versão do post-it/item aberto no modal, para avisar se outra pessoa
        // alterou o mesmo registro enquanto a edição estava aberta.
        let __editingNoteVersion = null;
        let __editingExtraVersion = null;

        const STORAGE_KEY = 'upe_fazendinha_board_v2';
        const STORAGE_META_KEY = 'upe_fazendinha_board_meta_v2';
        const EMAIL_CONFIG_KEY = 'upe_fazendinha_email_cfg_v1';
        const AUTOMATION_CONFIG_KEY = 'upe_fazendinha_automation_cfg_v1';
        const RESTRICTED_STORAGE_KEY = 'upe_fazendinha_restricted_v1';
        const EXTRA_BOARDS_STORAGE_KEY = 'upe_fazendinha_extra_boards_v1';
        const GOVERNANCE_STORAGE_KEY = 'upe_fazendinha_governance_v1';
        const FURNACE_TYPES_KEY = 'upe_fazendinha_furnace_types_v1';
        const DISCHARGE_SCHEDULE_STORAGE_KEY = 'upe_fazendinha_discharge_schedule_v1';
        const DISCHARGE_CELL_ALERT_KEY = 'upe_fazendinha_discharge_cell_alert_v1';
        const AUDIT_STORAGE_KEY = 'upe_fazendinha_audit_v1';
        const DEVICE_STORAGE_KEY = 'upe_fazendinha_device_v1';
        // Senha da equipe: NÃO existe neste código. O hash PBKDF2 vive em
        // meta/admin no Firebase. Verificação/definição: window.FB.verifyOrDefine()
        // e window.FB.changePassword() (firebase-bridge.js).

        const DAILY_SECTORS = ['CIVIL', 'ELÉTRICA', 'MECÂNICA', 'OPERAÇÃO', 'SEGURANÇA'];
        const TURMA_OPTIONS = ['TURMA A', 'TURMA B', 'TURMA C', 'TURMA D', 'ADMINISTRATIVO'];
        function normalizeTurma(value, fallback = 'TURMA A') {
            const raw = String(value || '').trim().toUpperCase().replace(/\s+/g, ' ');
            const legacy = {
                '1º TURNO': 'TURMA A', '1° TURNO': 'TURMA A', '1 TURNO': 'TURMA A', 'TURNO 1': 'TURMA A', 'A': 'TURMA A', 'TURNO A': 'TURMA A',
                '2º TURNO': 'TURMA B', '2° TURNO': 'TURMA B', '2 TURNO': 'TURMA B', 'TURNO 2': 'TURMA B', 'B': 'TURMA B', 'TURNO B': 'TURMA B',
                '3º TURNO': 'TURMA C', '3° TURNO': 'TURMA C', '3 TURNO': 'TURMA C', 'TURNO 3': 'TURMA C', 'C': 'TURMA C', 'TURNO C': 'TURMA C',
                '4º TURNO': 'TURMA D', '4° TURNO': 'TURMA D', '4 TURNO': 'TURMA D', 'TURNO 4': 'TURMA D', 'D': 'TURMA D', 'TURNO D': 'TURMA D',
                'LETRA A': 'TURMA A', 'LETRA B': 'TURMA B', 'LETRA C': 'TURMA C', 'LETRA D': 'TURMA D',
                'ADMINISTRATIVO': 'ADMINISTRATIVO'
            };
            return legacy[raw] || (TURMA_OPTIONS.includes(raw) ? raw : fallback);
        }
        function getTurmaDisplayLabel(value) {
            const normalized = normalizeTurma(value, String(value || '').trim().toUpperCase());
            const labels = { 'TURMA A': 'Letra A', 'TURMA B': 'Letra B', 'TURMA C': 'Letra C', 'TURMA D': 'Letra D', 'ADMINISTRATIVO': 'Administrativo' };
            return labels[normalized] || normalized || 'Turma não informada';
        }
        const DEFAULT_FURNACE_TYPE_LABELS = {
            'FR 01': 'FAS AM32',
            'FR 02': 'AM32 - TATU',
            'FR 03': 'AM32 - CÂMARA RETA IG',
            'FR 04': 'AM32 - TATU',
            'FR 05': 'AM32 - CÂMARA RETA IG',
            'FR 06': 'AM32 - CÂMARA RETA IG',
            'FR 07': 'AM32 - CÂMARA RETA IG',
            'FR 08': 'AM32 - CÂMARA RETA IG',
            'FR 09': 'AM32 - TATU 11',
            'FR 10': 'AM32 - CÂMARA RETA IG',
            'FR 11': 'FAS AM32',
            'FR 12': 'AM32 - CÂMARA RETA IG',
            'FR 13': 'FAS AM32',
            'FR 14': 'AM32 - CÂMARA RETA IG',
            'FR 15': 'AM32 - TATU',
            'FR 16': 'AM32 - CÂMARA RETA IG',
            'FR 17': 'FAS AM32',
            'FR 18': 'AM32 - CÂMARA RETA IG',
            'FR 19': 'AM32 - CÂMARA RETA IG',
            'FR 20': 'AM32 - TATU',
            'FR 21': 'AM32 - TATU',
            'FR 22': 'AM32 - CÂMARA RETA IG',
            'FR 23': 'FAS AM32',
            'FR 24': 'AM32 - CÂMARA RETA IG',
            'FR 25': 'AM32 - CÂMARA RETA IG',
            'FR 26': 'AM32 - CÂMARA RETA IG',
            'FR 27': 'AM32 - CÂMARA RETA IG',
            'FR 28': 'AM32 - CÂMARA RETA IG',
            'FR 29': 'FAS AM32',
            'FR 30': 'AM32 - CÂMARA RETA IG',
            'FR 31': 'AM32 - TATU',
            'FR 32': 'AM32 - TATU',
            'FR 33': 'AM700 - CÂMARA H IG',
            'FR 34': 'AM700 - CÂMARA H IG',
            'FR 35': 'AM700 - CÂMARA H IG',
            'FR 36': 'AM700 - CÂMARA H IG',
            'FR 37': 'AM700 - CÂMARA H IG',
            'FR 38': 'AM700 - CÂMARA H IG'
        };

        function sanitizeFurnaceTypeMap(raw) {
            const allowed = new Set(Object.keys(DEFAULT_FURNACE_TYPE_LABELS));
            const normalized = {};
            Object.entries(DEFAULT_FURNACE_TYPE_LABELS).forEach(([code, type]) => {
                normalized[code] = { type, updatedAt: '1970-01-01T00:00:00.000Z', updatedBy: 'Cadastro inicial' };
            });
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return normalized;
            Object.entries(raw).forEach(([code, value]) => {
                if (!allowed.has(code)) return;
                const type = String(typeof value === 'string' ? value : value?.type || '').trim().slice(0, 120);
                if (!type) return;
                const updatedAtRaw = typeof value === 'object' && value ? value.updatedAt : '';
                const updatedAt = Number.isFinite(Date.parse(updatedAtRaw || '')) ? new Date(updatedAtRaw).toISOString() : '1970-01-01T00:00:00.000Z';
                const updatedBy = String(typeof value === 'object' && value ? value.updatedBy || '' : '').trim().slice(0, 100) || 'Registro importado';
                normalized[code] = { type, updatedAt, updatedBy };
            });
            return normalized;
        }

        function mergeFurnaceTypeMaps(baseMap, incomingMap) {
            const base = sanitizeFurnaceTypeMap(baseMap);
            const incoming = sanitizeFurnaceTypeMap(incomingMap);
            Object.keys(DEFAULT_FURNACE_TYPE_LABELS).forEach(code => {
                const baseTime = Date.parse(base[code]?.updatedAt || '') || 0;
                const incomingTime = Date.parse(incoming[code]?.updatedAt || '') || 0;
                if (incomingTime > baseTime) base[code] = incoming[code];
            });
            return base;
        }

        function getFurnaceTypeLabel(furnaceCode) {
            return String(furnaceTypes?.[furnaceCode]?.type || DEFAULT_FURNACE_TYPE_LABELS[furnaceCode] || '').trim();
        }

        function loadFurnaceTypes(embedded, preferEmbedded) {
            // Base: tipos padrão do arquivo. Por cima: sobrescritas da equipe
            // no Firebase (panel/furnaceTypes).
            const cloud = window.__cloud || {};
            furnaceTypes = mergeFurnaceTypeMaps(DEFAULT_FURNACE_TYPE_LABELS, cloud.furnaceTypes || {});
        }

        function updateFurnaceTypeEditor() {
            const furnace = document.getElementById('cfgFurnaceTypeCode')?.value || 'FR 01';
            const field = document.getElementById('cfgFurnaceTypeValue');
            if (field) field.value = getFurnaceTypeLabel(furnace);
        }

        function requestFurnaceTypeChange() {
            const furnace = document.getElementById('cfgFurnaceTypeCode')?.value || '';
            const field = document.getElementById('cfgFurnaceTypeValue');
            const nextType = String(field?.value || '').trim();
            if (!Object.prototype.hasOwnProperty.call(DEFAULT_FURNACE_TYPE_LABELS, furnace)) {
                showToast('Selecione um forno válido.');
                return;
            }
            if (!nextType || nextType.length > 120) {
                showToast('Informe um tipo de forno entre 1 e 120 caracteres.');
                field?.focus();
                return;
            }
            const previousType = getFurnaceTypeLabel(furnace);
            if (nextType === previousType) {
                showToast('O tipo informado já está cadastrado para este forno.');
                return;
            }
            openPasswordModal({
                title: '🔒 Alterar tipo do forno',
                warningHtml: `A alteração do tipo do <strong>${escapeHTML(furnace)}</strong> exige autorização.<br><br><strong>Tipo atual:</strong> ${escapeHTML(previousType)}<br><strong>Novo tipo:</strong> ${escapeHTML(nextType)}<br><br>Essa mudança ficará registrada na Trilha de Auditoria.`,
                confirmLabel: 'Autorizar alteração',
                onConfirm: () => {
                    const operator = String(governanceSettings.currentOperator || '').trim() || 'Operador não identificado';
                    const updatedAt = new Date().toISOString();
                    furnaceTypes = sanitizeFurnaceTypeMap(furnaceTypes);
                    furnaceTypes[furnace] = { type: nextType, updatedAt, updatedBy: operator };
                    cloudWrite('panel/furnaceTypes/' + furnace, { type: nextType, updatedAt, updatedBy: operator });
                    appendAuditEvent('TIPO DE FORNO ALTERADO', 'Configurações / Tipos de Fornos', furnace,
                        `${furnace}: ${previousType} → ${nextType}. Responsável: ${operator}.`,
                        { furnace, previousType, newType: nextType, operator, updatedAt });
                    renderBoard();
                    showToast(`✅ Tipo do ${furnace} atualizado para ${nextType}.`);
                }
            });
        }

        const PRODUCTION_DAYS = ['SEGUNDA', 'TERÇA', 'QUARTA', 'QUINTA', 'SEXTA', 'SÁBADO', 'DOMINGO'];
        const PRODUCTION_SECTORS = ['SEGURANÇA', 'OPERAÇÃO', 'MECÂNICA', 'ELÉTRICA', 'CIVIL'];
        const MONTHS_PT_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
        const BOARD_ROWS = 12;
        const BOARD_MATRIX = [];
        const ALL_SLOTS = [];

        (function buildBoardStructure() {
            const col4Defs = [
                { code: 'FR 37', label: 'FR 37:' },
                { code: 'FR 38', label: 'FR 38:' },
                { code: 'QM',    label: 'QM:' },
                { code: 'EXT 01', label: 'EXT 01:' },
                { code: 'EXT 02', label: 'EXT 02:' },
                { code: 'EXT 03', label: 'EXT 03:' },
                { code: 'EXT 04', label: 'EXT 04:' },
                { code: 'EXT 05', label: 'EXT 05:' },
                { code: 'EXT 06', label: 'EXT 06:' },
                { code: 'EXT 07', label: 'EXT 07:' },
                { code: 'EXT 08', label: 'EXT 08:' },
                { code: 'EXT 09', label: 'EXT 09:' }
            ];

            for (let r = 0; r < BOARD_ROWS; r++) {
                const n1 = String(r + 1).padStart(2, '0');
                const n2 = String(r + 13).padStart(2, '0');
                const n3 = String(r + 25).padStart(2, '0');

                const rowSlots = [
                    { code: `FR ${n1}`, label: `FR ${n1}:`, isFurnace: true },
                    { code: `FR ${n2}`, label: `FR ${n2}:`, isFurnace: true },
                    { code: `FR ${n3}`, label: `FR ${n3}:`, isFurnace: true },
                    {
                        code: col4Defs[r].code,
                        label: col4Defs[r].label,
                        // Somente FR 37 e FR 38 são fornos físicos nesta quarta coluna;
                        // QM e EXT são posições auxiliares e não entram no KPI de 38 fornos.
                        isFurnace: r <= 1 && col4Defs[r].code.startsWith('FR ')
                    }
                ];
                BOARD_MATRIX.push(rowSlots);
                rowSlots.forEach(s => ALL_SLOTS.push(s));
            }
        })();

        // Local digitado fora dos 48 fixos do quadro (ex.: Pátio, Galpão 3).
        const CUSTOM_LOCATION_VALUE = '__OTHER__';
        const CUSTOM_LOCATION_MAX = 60;
        function normalizeCustomLocation(value) {
            const v = String(value || '').trim().toUpperCase().replace(/\s+/g, ' ');
            return v.length > CUSTOM_LOCATION_MAX ? v.slice(0, CUSTOM_LOCATION_MAX) : v;
        }
        function isCustomLocationNote(note) {
            const f = String(note?.furnace || '').trim();
            return Boolean(f) && !ALL_SLOTS.some(s => s.code === f);
        }
        function toggleCustomLocationField() {
            const sel = document.getElementById('noteFurnaceField');
            const wrap = document.getElementById('noteCustomLocationWrap');
            if (!sel || !wrap) return;
            wrap.style.display = sel.value === CUSTOM_LOCATION_VALUE ? 'block' : 'none';
        }
        function setNoteFurnaceField(furnace) {
            const sel = document.getElementById('noteFurnaceField');
            const custom = document.getElementById('noteCustomLocationField');
            const f = String(furnace || '').trim();
            if (f && !ALL_SLOTS.some(s => s.code === f)) {
                sel.value = CUSTOM_LOCATION_VALUE;
                if (custom) custom.value = f;
            } else {
                sel.value = f;
                if (custom) custom.value = '';
            }
            toggleCustomLocationField();
        }
        function openCustomLocationNoteModal(presetLocation = '') {
            openNoteModal('FR 01');
            const sel = document.getElementById('noteFurnaceField');
            if (sel) sel.value = CUSTOM_LOCATION_VALUE;
            const custom = document.getElementById('noteCustomLocationField');
            if (custom) custom.value = normalizeCustomLocation(presetLocation);
            toggleCustomLocationField();
            document.getElementById('noteModalTitle').textContent = 'Novo Post-it — Outro local';
            setTimeout(() => document.getElementById(presetLocation ? 'noteTextField' : 'noteCustomLocationField').focus(), 60);
        }

        /* ----------------------------------------------------------------------
           2. ESTADO GLOBAL
           ---------------------------------------------------------------------- */
        let notes = [];
        let productionItems = [];
        let communicationItems = [];
        let dischargeSchedule = null;
        let dischargeScheduleSelectedDate = '';
        let dischargeCellAlertEnabled = true; // Destaque verde no Quadro Principal, configurável pelo usuário.
        let draggedProductionItemId = null;
        let activeStatusFilter = 'all'; // filtros aplicáveis ao Quadro Principal
        let activeBoard = 'main';       // 'main' | 'daily' | 'production' | 'communications'
        let dashboardPeriod = 'currentMonth'; // 'currentMonth' | 'lastMonth' | 'last90' | 'all' | 'customMonth'
        let draggedNoteId = null;
        let emailConfig = { to: '', cc: '' };
        let automationConfig = null;
        let furnaceTypes = sanitizeFurnaceTypeMap(DEFAULT_FURNACE_TYPE_LABELS);
        let restrictedFurnaces = []; // Lista derivada para compatibilidade com os painéis existentes
        let restrictedFurnaceStates = {}; // Estado versionado por forno, usado na mesclagem entre instalações
        let pendingPasswordAction = null;
        let authorizedDateFields = new Set();
        let protectedDateOriginals = {};
        let authorizedDeadlineFields = new Set();
        let protectedDeadlineOriginals = {};
        let noteModalSource = 'other'; // 'main' mostra exclusão; Plano do Dia/Histórico não mostram.
        let enteredFullscreenViaTV = false;
        let suppressBeforeUnloadUntil = 0;
        let isDispatchingOverdue = false;
        let lastRenderedDateISO = '';
        let governanceSettings = { currentOperator: '', defaultShift: 'TURMA A' };
        let auditLog = [];
        let auditBaseline = { notes: [], productionItems: [], communicationItems: [] };
        let governanceDbPromise = null;
        let autoBackupTimer = null;
        let lastBackupAt = 0;
        let currentDeviceId = '';
        let lastImportConflicts = [];
        let fileLocalDivergenceInfo = { divergent: false, embeddedSavedAt: 0, localSavedAt: 0, localDataPresent: false };

        /* ----------------------------------------------------------------------
           3. UTILITÁRIOS DE DATA, PRAZO E FORMATAÇÃO
           ---------------------------------------------------------------------- */
        function getTodayISO() {
            const d = new Date();
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }

        function offsetDateISO(daysDelta) {
            const d = new Date();
            d.setDate(d.getDate() + daysDelta);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }

        function parseISODateToUTC(isoStr) {
            const match = String(isoStr || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
            if (!match) return null;
            const y = Number(match[1]);
            const m = Number(match[2]);
            const d = Number(match[3]);
            if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d) || m < 1 || m > 12 || d < 1 || d > 31) return null;
            const parsed = new Date(0);
            parsed.setUTCHours(0, 0, 0, 0);
            parsed.setUTCFullYear(y, m - 1, d);
            if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== m - 1 || parsed.getUTCDate() !== d) return null;
            return parsed.getTime();
        }

        function diffDaysISO(startISO, endISO) {
            const s = parseISODateToUTC(startISO);
            const e = parseISODateToUTC(endISO);
            if (s === null || e === null) return null;
            return Math.max(0, Math.round((e - s) / 86400000));
        }

        function normalizeKey(str) {
            return String(str || '')
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .trim()
                .toLowerCase();
        }

        function formatDateBR(isoStr) {
            const datePart = String(isoStr || '').slice(0, 10);
            if (parseISODateToUTC(datePart) === null) return '--/--/----';
            const [y, m, d] = datePart.split('-');
            return `${d}/${m}/${y}`;
        }

        function formatMonthYearLabel(ym) {
            if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || '';
            const [y, m] = ym.split('-').map(Number);
            return `${MONTHS_PT_SHORT[(m - 1) % 12]}/${y}`;
        }

        function escapeHTML(str) {
            return String(str || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        // Produz um literal JavaScript seguro dentro de um atributo HTML onclick.
        function escapeJSAttribute(value) {
            return escapeHTML(JSON.stringify(String(value ?? '')));
        }

        function generateId() {
            return 'n_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
        }

        function getDeadlineDays() {
            const val = Number(automationConfig && automationConfig.deadlineDays);
            return Number.isFinite(val) && val >= 1 && val <= 365 ? Math.floor(val) : 7;
        }

        function normalizeIndividualDeadlineDays(value) {
            if (value === null || value === undefined || String(value).trim() === '') return null;
            const days = Number(value);
            return Number.isInteger(days) && days >= 1 && days <= 365 ? days : null;
        }

        function getDeadlineLimit(note) {
            return normalizeIndividualDeadlineDays(note?.deadlineDays) || getDeadlineDays();
        }

        // Fixa o prazo padrão atualmente aplicado em registros antigos que ainda não
        // possuíam prazo individual. Isso impede que uma mudança futura nas
        // Configurações altere retroativamente o vencimento de um post-it já criado.
        function freezeLegacyDeadlineDefaults() {
            const defaultDays = getDeadlineDays();
            let notesChanged = 0;
            let extrasChanged = 0;
            notes = notes.map(note => {
                if (normalizeIndividualDeadlineDays(note.deadlineDays)) return note;
                notesChanged++;
                return { ...note, deadlineDays: defaultDays };
            });
            productionItems = productionItems.map(item => {
                if (normalizeIndividualDeadlineDays(item.deadlineDays)) return item;
                extrasChanged++;
                return { ...item, deadlineDays: defaultDays };
            });
            communicationItems = communicationItems.map(item => {
                if (normalizeIndividualDeadlineDays(item.deadlineDays)) return item;
                extrasChanged++;
                return { ...item, deadlineDays: defaultDays };
            });
            const total = notesChanged + extrasChanged;
            if (!total) return 0;
            cloudWrite('panel/notes', cloudMap(notes));
            cloudWrite('panel/boards', { production: cloudMap(productionItems), communications: cloudMap(communicationItems) });
            appendAuditEvent('FIXAÇÃO DE PRAZOS DE REGISTROS ANTERIORES', 'Sistema', '',
                `${total} post-it(s) antigo(s) tiveram o prazo padrão atual (${defaultDays} dias) fixado como prazo individual para evitar alterações retroativas.`,
                { deadlineDays: defaultDays, notesChanged, extraItemsChanged: extrasChanged });
            auditBaseline = { notes: safeClone(notes), productionItems: safeClone(productionItems), communicationItems: safeClone(communicationItems) };
            updateSaveFileUI();
            scheduleAutomaticBackup('Fixação de prazos dos post-its anteriores');
            return total;
        }

        function resetDateProtectionState() {
            authorizedDateFields = new Set();
            protectedDateOriginals = {};
            authorizedDeadlineFields = new Set();
            protectedDeadlineOriginals = {};
        }

        function configureProtectedDeadlineField(fieldId, buttonId, originalValue, isExisting = false) {
            const field = document.getElementById(fieldId);
            const button = document.getElementById(buttonId);
            if (!field) return;
            const original = normalizeIndividualDeadlineDays(originalValue) || (isExisting ? getDeadlineDays() : null);
            protectedDeadlineOriginals[fieldId] = original;
            authorizedDeadlineFields.delete(fieldId);
            if (isExisting && original) field.value = String(original);
            else if (!isExisting) field.value = '';
            field.disabled = Boolean(isExisting && original);
            if (button) {
                button.disabled = false;
                button.style.display = isExisting && original ? 'inline-flex' : 'none';
                button.textContent = isExisting && original ? '🔒 Alterar com senha' : '';
            }
        }

        function requestDeadlineChangeAuthorization(fieldId, label) {
            const field = document.getElementById(fieldId);
            if (!field) return;
            if (!protectedDeadlineOriginals[fieldId]) { field.disabled = false; return; }
            openPasswordModal({
                title: '🔒 Autorizar alteração do prazo',
                warningHtml: `Para alterar o <strong>${escapeHTML(label)}</strong> de um post-it já salvo, informe o código local de autorização. O prazo novo será registrado na Trilha de Auditoria.`,
                confirmLabel: 'Autorizar alteração do prazo',
                onConfirm: () => {
                    authorizedDeadlineFields.add(fieldId);
                    field.disabled = false;
                    const button = document.getElementById(fieldId === 'noteDeadlineDaysField' ? 'noteDeadlineUnlockBtn' : 'extraNoteDeadlineUnlockBtn');
                    if (button) { button.textContent = '✓ Autorizado nesta edição'; button.disabled = true; }
                    showToast(`🔓 Alteração autorizada: ${label}. A mudança será registrada ao salvar.`);
                }
            });
        }

        function validateProtectedDeadlineChange(fieldId, oldValue, newValue, label) {
            const oldDays = normalizeIndividualDeadlineDays(oldValue) || getDeadlineDays();
            const newDays = normalizeIndividualDeadlineDays(newValue) || getDeadlineDays();
            if (oldDays === newDays || authorizedDeadlineFields.has(fieldId)) return true;
            showToast(`🔒 ${label} já está definido neste post-it. Para alterá-lo, use “Alterar com senha” e informe o código de autorização.`);
            return false;
        }

        function recordAuthorizedDeadlineChanges(entries, recordId, boardLabel) {
            entries.forEach(entry => {
                const oldDays = normalizeIndividualDeadlineDays(entry.oldValue) || getDeadlineDays();
                const newDays = normalizeIndividualDeadlineDays(entry.newValue) || getDeadlineDays();
                if (oldDays === newDays || !authorizedDeadlineFields.has(entry.fieldId)) return;
                appendAuditEvent('ALTERAÇÃO DE PRAZO AUTORIZADA', boardLabel, recordId,
                    `Prazo de vencimento: ${oldDays} → ${newDays} dia(s). Alteração autorizada por código local e registrada por ${governanceSettings.currentOperator || 'Operador não identificado'}.`,
                    { field: entry.fieldId, oldValue: oldDays, newValue: newDays, authorizedBy: governanceSettings.currentOperator || '' });
            });
        }

        function configureProtectedDateField(fieldId, buttonId, originalValue) {
            const field = document.getElementById(fieldId);
            const button = document.getElementById(buttonId);
            if (!field) return;
            const original = String(originalValue || '').slice(0, 10);
            protectedDateOriginals[fieldId] = original;
            authorizedDateFields.delete(fieldId);
            const locked = Boolean(original);
            field.disabled = locked;
            if (button) {
                button.disabled = false;
                button.style.display = locked ? 'inline-flex' : 'none';
                button.textContent = locked ? '🔒 Alterar com senha' : '';
            }
        }

        function requestDateChangeAuthorization(fieldId, label) {
            const field = document.getElementById(fieldId);
            if (!field) return;
            if (!protectedDateOriginals[fieldId]) {
                field.disabled = false;
                return;
            }
            openPasswordModal({
                title: '🔒 Autorizar alteração de data',
                warningHtml: `Para alterar <strong>${escapeHTML(label)}</strong> de um post-it já salvo, informe o código local de autorização. A alteração será registrada na Trilha de Auditoria.`,
                confirmLabel: 'Autorizar alteração',
                onConfirm: () => {
                    authorizedDateFields.add(fieldId);
                    field.disabled = false;
                    const button = document.getElementById(fieldId === 'noteDateField' ? 'noteDateUnlockBtn' :
                        fieldId === 'dailyPlannedDateField' ? 'dailyPlannedDateUnlockBtn' :
                        fieldId === 'extraNoteDateField' ? 'extraNoteDateUnlockBtn' :
                        fieldId === 'extraProductionPlannedDateField' ? 'extraProductionPlannedDateUnlockBtn' : '');
                    if (button) { button.textContent = '✓ Autorizado nesta edição'; button.disabled = true; }
                    showToast(`🔓 Alteração autorizada: ${label}. A mudança será registrada ao salvar.`);
                }
            });
        }

        function validateProtectedDateChange(fieldId, oldValue, newValue, label) {
            const oldDate = String(oldValue || '').slice(0, 10);
            const newDate = String(newValue || '').slice(0, 10);
            if (!oldDate || oldDate === newDate || authorizedDateFields.has(fieldId)) return true;
            showToast(`🔒 ${label} já está registrada. Para alterá-la, use “Alterar com senha” e informe o código de autorização.`);
            return false;
        }

        function recordAuthorizedDateChanges(entries, recordId, boardLabel) {
            entries.forEach(entry => {
                const oldValue = String(entry.oldValue || '').slice(0, 10);
                const newValue = String(entry.newValue || '').slice(0, 10);
                if (!oldValue || !newValue || oldValue === newValue || !authorizedDateFields.has(entry.fieldId)) return;
                appendAuditEvent('ALTERAÇÃO DE DATA AUTORIZADA', boardLabel, recordId,
                    `${entry.label}: ${formatDateBR(oldValue)} → ${formatDateBR(newValue)}. Alteração liberada por código local e salva por ${governanceSettings.currentOperator || 'Operador não identificado'}.`,
                    { field: entry.fieldId, oldValue, newValue, authorizedBy: governanceSettings.currentOperator || '' });
            });
        }

        function getDeadlineInfo(note) {
            const limit = getDeadlineLimit(note);
            if (!note || note.completed || note.archived || !note.date) {
                return { daysElapsed: 0, daysRemaining: limit, isOverdue: false, limit };
            }
            const noteUTC = parseISODateToUTC(note.date);
            if (noteUTC === null) {
                return { daysElapsed: 0, daysRemaining: limit, isOverdue: false, limit };
            }
            const now = new Date();
            const todayUTC = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
            const diffDays = Math.round((todayUTC - noteUTC) / 86400000);
            return {
                daysElapsed: Math.max(0, diffDays),
                daysRemaining: limit - diffDays,
                isOverdue: diffDays >= limit,
                limit
            };
        }

        function showToast(msg) {
            const el = document.getElementById('toast');
            if (!el) return;
            el.textContent = msg;
            el.classList.add('show');
            clearTimeout(window.__toastTimer);
            window.__toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
        }

        function startLiveClock() {
            lastRenderedDateISO = getTodayISO();
            function tick() {
                const now = new Date();
                const dateStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
                const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

                const dEl = document.getElementById('liveDateText');
                const tEl = document.getElementById('liveTimeText');
                const dailyEl = document.getElementById('dailyBoardDateLabel');
                if (dEl) dEl.textContent = dateStr;
                if (tEl) tEl.textContent = timeStr;
                if (dailyEl) dailyEl.textContent = `Data: ${dateStr}`;

                // Atualiza prazos automaticamente na virada da meia-noite (útil no Modo TV 24h)
                const currentISO = getTodayISO();
                if (currentISO !== lastRenderedDateISO) {
                    const previousISO = lastRenderedDateISO;
                    // Se o Dashboard estava acompanhando o dia atual, acompanha a virada.
                    // Uma data escolhida manualmente (outro dia) é preservada.
                    if (!dischargeScheduleSelectedDate || dischargeScheduleSelectedDate === previousISO) {
                        dischargeScheduleSelectedDate = currentISO;
                    }
                    lastRenderedDateISO = currentISO;
                    renderBoard();
                    if (document.getElementById('dashboardModal')?.classList.contains('open')) {
                        renderDashboard();
                    }
                    if (automationConfig && automationConfig.autoSendOnLoad && automationConfig.webhookUrl) {
                        dispatchOverdueEmails(true);
                    }
                }
            }
            tick();
            setInterval(tick, 1000);
        }

        /* ----------------------------------------------------------------------
           4. DADOS PADRÃO E PERSISTÊNCIA (LOCALSTORAGE + EMBUTIDO NO HTML)
           ---------------------------------------------------------------------- */
        function getDefaultAutomationConfig() {
            return {
                deadlineDays: 7,
                webhookUrl: '',
                fallbackEmail: '',
                autoSendOnLoad: false,
                areas: [
                    { area: 'Civil', email: '' },
                    { area: 'Elétrica', email: '' },
                    { area: 'Mecânica', email: '' },
                    { area: 'Operação', email: '' },
                    { area: 'Segurança', email: '' },
                    { area: 'Alvenaria', email: '' },
                    { area: 'Caldeiraria', email: '' },
                    { area: 'Manutenção', email: '' },
                    { area: 'Engenharia', email: '' },
                    { area: 'Inspeção', email: '' },
                    { area: 'Coordenação', email: '' }
                ]
            };
        }

        function sanitizeAutomationConfig(raw) {
            const def = getDefaultAutomationConfig();
            if (!raw || typeof raw !== 'object') return def;
            const days = Number(raw.deadlineDays);
            const cleanAreas = Array.isArray(raw.areas) && raw.areas.length
                ? raw.areas
                    .map(a => ({ area: String(a.area || '').trim(), email: String(a.email || '').trim() }))
                    .filter(a => a.area)
                : def.areas;

            return {
                deadlineDays: Number.isFinite(days) && days >= 1 && days <= 365 ? Math.floor(days) : 7,
                webhookUrl: String(raw.webhookUrl || '').trim(),
                fallbackEmail: String(raw.fallbackEmail || '').trim(),
                autoSendOnLoad: Boolean(raw.autoSendOnLoad),
                areas: cleanAreas
            };
        }

        function getDefaultNotes() {
            // Quadro operacional começa vazio. Dados de demonstração não devem
            // aparecer como demandas reais na primeira abertura.
            return [];
        }

        function normalizeNote(raw) {
            raw = raw && typeof raw === 'object' ? raw : {};
            // Compatibilidade: registros antigos arquivados são normalizados como concluídos.
            // Nunca mantemos archived=true com completed=false.
            const completed = Boolean(raw.completed || raw.archived);
            const archived = completed;
            const inDailyPlan = Boolean(raw.inDailyPlan);
            const sectorRaw = String(raw.dailySector || '').toUpperCase().trim();
            const validSector = DAILY_SECTORS.includes(sectorRaw) ? sectorRaw : (inDailyPlan ? 'OPERAÇÃO' : '');
            const safeId = String(raw.id || '').replace(/[^a-zA-Z0-9_-]/g, '') || generateId();
            const rawDate = String(raw.date || '').slice(0, 10);
            const normalizedDate = parseISODateToUTC(rawDate) !== null ? rawDate : getTodayISO();
            const rawCompletedAt = String(raw.completedAt || '').slice(0, 10);
            const normalizedCompletedAt = parseISODateToUTC(rawCompletedAt) !== null
                ? rawCompletedAt
                : (completed ? getTodayISO() : '');
            return {
                id: safeId,
                furnace: String(raw.furnace || '').trim(),
                date: normalizedDate,
                responsible: String(raw.responsible || '').trim(),
                text: String(raw.text || '').trim(),
                inDailyPlan,
                inProductionPlan: Boolean(raw.inProductionPlan),
                productionItemId: String(raw.productionItemId || '').trim().slice(0, 120),
                inCommunicationBoard: Boolean(raw.inCommunicationBoard),
                communicationItemId: String(raw.communicationItemId || '').trim().slice(0, 120),
                dailySector: validSector,
                completed,
                archived,
                completedAt: normalizedCompletedAt,
                completedBy: String(raw.completedBy || '').trim().slice(0, 100),
                notifiedOverdue: Boolean(raw.notifiedOverdue),
                deadlineDays: normalizeIndividualDeadlineDays(raw.deadlineDays),
                plannedFor: parseISODateToUTC(String(raw.plannedFor || '').slice(0, 10)) !== null ? String(raw.plannedFor).slice(0, 10) : (inDailyPlan ? normalizedDate : ''),
                shift: normalizeTurma(raw.shift, inDailyPlan ? 'TURMA A' : ''),
                followUp: String(raw.followUp || '').trim().slice(0, 1200),
                createdAtISO: String(raw.createdAtISO || (raw.date ? `${normalizedDate}T12:00:00.000Z` : new Date().toISOString())),
                updatedAtISO: String(raw.updatedAtISO || raw.createdAtISO || (raw.date ? `${normalizedDate}T12:00:00.000Z` : new Date().toISOString())),
                createdBy: String(raw.createdBy || '').trim().slice(0, 100),
                updatedBy: String(raw.updatedBy || raw.createdBy || '').trim().slice(0, 100),
                // Versão para concorrência otimista no Firebase: cada alteração
                // incrementa; uma edição aberta sobre versão antiga avisa.
                version: Number.isInteger(raw.version) && raw.version >= 1 ? raw.version : 1
            };
        }

        function normalizeNotesList(arr) {
            if (!Array.isArray(arr)) return [];
            const seenIds = new Set();
            const normalized = [];
            arr.forEach(raw => {
                const note = normalizeNote(raw);
                if (!note.text) return;
                if (seenIds.has(note.id)) note.id = generateId();
                seenIds.add(note.id);
                normalized.push(note);
            });
            return normalized;
        }

        function readEmbeddedBoardData() {
            // O painel original lia dados embutidos no HTML salvo. Na versão
            // Firebase não há dados embutidos: a fonte é o nó "panel" do banco.
            return null;
        }

        function getLocalSavedTimestamp() {
            // Não há mais "salvamento local": cada alteração vai para o Firebase.
            return 0;
        }

        function setLocalSavedTimestamp(ts) {
            // Não há mais "salvamento local": cada alteração vai para o Firebase.
            return true;
        }

        function sanitizeRestrictedList(raw) {
            if (!Array.isArray(raw)) return [];
            const validSlotCodes = new Set(ALL_SLOTS.map(s => s.code));
            const seen = new Set();
            const out = [];
            raw.forEach(code => {
                const clean = String(code || '').trim();
                if (clean && validSlotCodes.has(clean) && !seen.has(clean)) { seen.add(clean); out.push(clean); }
            });
            return out;
        }

        function sanitizeRestrictedStateMap(raw, fallbackAt = '1970-01-01T00:00:00.000Z') {
            const validSlotCodes = new Set(ALL_SLOTS.map(slot => slot.code));
            const result = {};
            if (Array.isArray(raw)) {
                raw.forEach(code => {
                    const furnace = String(code || '').trim();
                    if (!validSlotCodes.has(furnace)) return;
                    result[furnace] = {
                        active: true,
                        reason: 'Interdição registrada em versão anterior do painel',
                        updatedAt: fallbackAt,
                        updatedBy: 'Registro anterior',
                        blockedAt: fallbackAt,
                        releasedAt: ''
                    };
                });
                return result;
            }
            if (!raw || typeof raw !== 'object') return result;
            Object.entries(raw).forEach(([code, value]) => {
                const furnace = String(code || '').trim();
                if (!validSlotCodes.has(furnace) || !value || typeof value !== 'object') return;
                const updatedAt = String(value.updatedAt || fallbackAt || '1970-01-01T00:00:00.000Z');
                result[furnace] = {
                    active: Boolean(value.active),
                    reason: String(value.reason || '').trim().slice(0, 600),
                    updatedAt: Number.isFinite(Date.parse(updatedAt)) ? updatedAt : '1970-01-01T00:00:00.000Z',
                    updatedBy: String(value.updatedBy || '').trim().slice(0, 120),
                    blockedAt: String(value.blockedAt || (value.active ? updatedAt : '')).slice(0, 40),
                    blockedBy: String(value.blockedBy || (value.active ? value.updatedBy : '')).trim().slice(0, 120),
                    releasedAt: String(value.releasedAt || (!value.active ? updatedAt : '')).slice(0, 40),
                    releasedBy: String(value.releasedBy || (!value.active ? value.updatedBy : '')).trim().slice(0, 120)
                };
            });
            return result;
        }

        function mergeRestrictedStateMaps(localMap, importedMap) {
            const merged = { ...sanitizeRestrictedStateMap(localMap) };
            const incoming = sanitizeRestrictedStateMap(importedMap);
            Object.entries(incoming).forEach(([furnace, state]) => {
                const local = merged[furnace];
                const localTime = Date.parse(local?.updatedAt || '') || 0;
                const incomingTime = Date.parse(state.updatedAt || '') || 0;
                if (!local || incomingTime > localTime) merged[furnace] = state;
            });
            return merged;
        }

        // Restauração de backup não é uma ação de liberação de segurança.
        // Mantém o estado atual de cada forno e só aceita do backup eventos de BLOQUEIO
        // mais recentes. Estados inativos do backup nunca liberam uma interdição atual.
        function mergeRestrictedStateMapsForRestore(currentMap, backupMap, backupFallbackAt = '1970-01-01T00:00:00.000Z') {
            const merged = { ...sanitizeRestrictedStateMap(currentMap) };
            const backup = sanitizeRestrictedStateMap(backupMap, backupFallbackAt);
            Object.entries(backup).forEach(([furnace, state]) => {
                if (!state || state.active !== true) return;
                const current = merged[furnace];
                const currentTime = Date.parse(current?.updatedAt || '') || 0;
                const backupTime = Date.parse(state.updatedAt || '') || 0;
                // Um bloqueio mais novo pode ser recuperado; um backup nunca remove bloqueio.
                if (!current || backupTime > currentTime) merged[furnace] = state;
            });
            return merged;
        }

        function syncRestrictedFurnaceList() {
            restrictedFurnaces = Object.entries(restrictedFurnaceStates || {})
                .filter(([, state]) => state && state.active)
                .map(([furnace]) => furnace)
                .sort((a,b) => a.localeCompare(b));
            return restrictedFurnaces;
        }

        function getRestrictedFurnaceState(furnaceCode) {
            return restrictedFurnaceStates?.[furnaceCode] || null;
        }

        function loadRestrictedFurnaces(embedded, preferEmbedded) {
            const cloud = window.__cloud || {};
            restrictedFurnaceStates = sanitizeRestrictedStateMap(cloud.restrictions || {}, '1970-01-01T00:00:00.000Z');
            syncRestrictedFurnaceList();
        }

        function loadEmailConfig(embedded, preferEmbedded) {
            // Destinatários do Plano do Dia: compartilhados (panel/emailConfig).
            const cloud = window.__cloud || {};
            emailConfig = { to: String(cloud.emailConfig?.to || ''), cc: String(cloud.emailConfig?.cc || '') };
        }

        function loadAutomationConfig(embedded, preferEmbedded) {
            // Compartilhado (Firebase, panel/settings): prazo e áreas.
            // Só neste navegador (localStorage): webhook, e-mail padrão, envio automático.
            let localPart = null;
            try { localPart = JSON.parse(localStorage.getItem('upe_local_settings') || 'null'); } catch (e) {}
            const shared = (window.__cloud && window.__cloud.settings) || {};
            automationConfig = sanitizeAutomationConfig({
                deadlineDays: shared.deadlineDays,
                webhookUrl: localPart?.webhookUrl || '',
                fallbackEmail: localPart?.fallbackEmail || '',
                autoSendOnLoad: Boolean(localPart?.autoSendOnLoad),
                areas: Array.isArray(shared.areas) && shared.areas.length ? shared.areas : undefined
            });
            dischargeCellAlertEnabled = shared.dischargeAlert !== false;
        }
        function saveLocalAutomationPart() {
            try {
                localStorage.setItem('upe_local_settings', JSON.stringify({
                    webhookUrl: automationConfig.webhookUrl || '',
                    fallbackEmail: automationConfig.fallbackEmail || '',
                    autoSendOnLoad: Boolean(automationConfig.autoSendOnLoad)
                }));
            } catch (e) {}
        }

        function splitReaderNames(raw) {
            const values = Array.isArray(raw) ? raw : String(raw || '').split(/[;,\n]+/);
            const seen = new Set();
            return values.map(value => String(value || '').trim().slice(0,100))
                .filter(value => value && !seen.has(normalizeKey(value)) && seen.add(normalizeKey(value)));
        }

        function normalizeExtraItem(raw, board) {
            raw = raw && typeof raw === 'object' ? raw : {};
            const rawDate = String(raw.date || '').slice(0, 10);
            const date = parseISODateToUTC(rawDate) !== null ? rawDate : getTodayISO();
            const safeId = String(raw.id || '').replace(/[^a-zA-Z0-9_-]/g, '') || generateId();
            const item = {
                id: safeId,
                date,
                responsible: String(raw.responsible || '').trim().slice(0, 120),
                text: String(raw.text || '').trim().slice(0, 2000),
                createdAt: String(raw.createdAt || date).slice(0, 10),
                updatedAt: String(raw.updatedAt || date).slice(0, 10),
                createdAtISO: String(raw.createdAtISO || `${date}T12:00:00.000Z`),
                updatedAtISO: String(raw.updatedAtISO || raw.createdAtISO || `${date}T12:00:00.000Z`),
                createdBy: String(raw.createdBy || '').trim().slice(0, 100),
                updatedBy: String(raw.updatedBy || raw.createdBy || '').trim().slice(0, 100),
                version: Number.isInteger(raw.version) && raw.version >= 1 ? raw.version : 1,
                followUp: String(raw.followUp || '').trim().slice(0, 1200),
                location: String(raw.location || '').trim().slice(0, 60),
                acknowledgements: Array.isArray(raw.acknowledgements) ? raw.acknowledgements.slice(-100).map(a => ({
                    operator: String(a.operator || '').trim().slice(0, 100),
                    at: String(a.at || ''),
                    deviceId: String(a.deviceId || '').slice(0, 80)
                })).filter(a => a.operator && a.at) : [],
                requiredReaders: splitReaderNames(raw.requiredReaders || []),
                expiresOn: parseISODateToUTC(String(raw.expiresOn || '').slice(0,10)) !== null ? String(raw.expiresOn).slice(0,10) : '',
                shift: normalizeTurma(raw.shift, normalizeTurma(governanceSettings.defaultShift, 'TURMA A')),
                completed: Boolean(raw.completed || raw.archived),
                archived: Boolean(raw.completed || raw.archived),
                completedAt: String(raw.completedAt || '').slice(0, 10),
                completedBy: String(raw.completedBy || '').trim().slice(0, 120),
                deadlineDays: normalizeIndividualDeadlineDays(raw.deadlineDays),
                sourceNoteId: String(raw.sourceNoteId || '').trim().slice(0, 120),
                sourceFurnace: String(raw.sourceFurnace || '').trim().slice(0, 40),
                openedDate: parseISODateToUTC(String(raw.openedDate || raw.date || '').slice(0,10)) !== null ? String(raw.openedDate || raw.date).slice(0,10) : date
            };
            if (board === 'production') {
                const plannedDate = String(raw.plannedDate || date).slice(0,10);
                item.plannedDate = parseISODateToUTC(plannedDate) !== null ? plannedDate : date;
            }
            if (board === 'production') {
                const day = String(raw.day || 'SEGUNDA').toUpperCase().trim();
                const sector = String(raw.sector || 'OPERAÇÃO').toUpperCase().trim();
                item.day = PRODUCTION_DAYS.includes(day) ? day : 'SEGUNDA';
                item.sector = PRODUCTION_SECTORS.includes(sector) ? sector : 'OPERAÇÃO';
            }
            return item;
        }

        function normalizeExtraItemList(raw, board) {
            if (!Array.isArray(raw)) return [];
            const seen = new Set();
            const out = [];
            raw.forEach(entry => {
                const item = normalizeExtraItem(entry, board);
                if (!item.text) return;
                if (seen.has(item.id)) item.id = generateId();
                seen.add(item.id);
                out.push(item);
            });
            return out;
        }


        function loadExtraBoards() {
            const cloud = window.__cloud || {};
            productionItems = normalizeExtraItemList(Array.isArray(cloud.production) ? cloud.production : [], 'production');
            communicationItems = normalizeExtraItemList(Array.isArray(cloud.communications) ? cloud.communications : [], 'communications');
        }

        function saveExtraBoards(markUnsaved = true) {
            productionItems = normalizeExtraItemList(productionItems, 'production');
            communicationItems = normalizeExtraItemList(communicationItems, 'communications');
            cloudWrite('panel/boards', { production: cloudMap(productionItems), communications: cloudMap(communicationItems) });
            renderExtraBoards();
        }

        function loadDischargeCellAlertSetting(embedded, preferEmbedded) {
            const cloud = window.__cloud || {};
            dischargeCellAlertEnabled = cloud.settings?.dischargeAlert !== false;
        }

        function loadNotes() {
            const cloud = window.__cloud || {};
            loadDischargeCellAlertSetting();
            loadFurnaceTypes();
            loadEmailConfig();
            loadAutomationConfig();
            loadRestrictedFurnaces();
            return normalizeNotesList(Array.isArray(cloud.notes) ? cloud.notes : []);
        }

        function saveNotes(updatedList, markUnsaved = true) {
            notes = normalizeNotesList(updatedList);
            cloudWrite('panel/notes', cloudMap(notes));
            renderBoard();
            if (document.getElementById('dashboardModal')?.classList.contains('open')) {
                renderDashboard();
            }
        }

        function persistRestrictedFurnaceStates(nextMap, markUnsaved = true, options = {}) {
            const candidate = sanitizeRestrictedStateMap(nextMap);
            const authorizedReleaseFurnace = String(options?.authorizedReleaseFurnace || '').trim();
            // Uma interdição ativa só pode virar inativa pela tela de Segurança,
            // depois da confirmação, motivo, identificação e código de autorização.
            Object.entries(restrictedFurnaceStates || {}).forEach(([furnace, current]) => {
                if (current?.active && candidate[furnace]?.active !== true && furnace !== authorizedReleaseFurnace) {
                    candidate[furnace] = current;
                }
            });
            restrictedFurnaceStates = candidate;
            syncRestrictedFurnaceList();
            cloudWrite('panel/restrictions', restrictedFurnaceStates);
        }
        function persistRestrictedFurnaces(list, markUnsaved = true) {
            const wanted = new Set(sanitizeRestrictedList(list));
            const next = { ...restrictedFurnaceStates };
            const now = new Date().toISOString();
            ALL_SLOTS.forEach(slot => {
                const current = next[slot.code];
                const desired = wanted.has(slot.code);
                if (!current?.active && desired) {
                    next[slot.code] = {
                        ...(current || {}), active: true,
                        reason: 'Interdição registrada por rotina compatível',
                        updatedAt: now, updatedBy: getCurrentOperator() || 'Sistema',
                        blockedAt: now, blockedBy: getCurrentOperator() || 'Sistema', releasedAt: '', releasedBy: ''
                    };
                }
                // current.active && !desired é deliberadamente ignorado.
            });
            persistRestrictedFurnaceStates(next, markUnsaved);
        }

        function updateSaveFileUI() {
            // Removido com o salvamento em arquivo: não há indicador de salvamento
            // em arquivo. Mantido como no-op para compatibilidade com as chamadas.
        }



        function toggleFurnaceRestricted(furnaceCode, event) {
            openFurnaceRestrictionModal(furnaceCode, event);
        }

        function openFurnaceRestrictionModal(furnaceCode, event) {
            if (event) event.stopPropagation();
            const slot = ALL_SLOTS.find(item => item.code === furnaceCode);
            if (!slot) return;
            const state = getRestrictedFurnaceState(furnaceCode);
            const active = Boolean(state?.active);
            const modal = document.getElementById('securityRestrictionModal');
            document.getElementById('securityRestrictionFurnaceField').value = furnaceCode;
            document.getElementById('securityRestrictionModalTitle').textContent = active
                ? `🔓 Liberar acesso — ${furnaceCode}` : `🚫 Interditar acesso — ${furnaceCode}`;
            document.getElementById('securityRestrictionModeText').textContent = active
                ? `Este forno está interditado desde ${state?.blockedAt ? new Date(state.blockedAt).toLocaleString('pt-BR') : 'data não informada'}. Motivo atual: ${state?.reason || 'não registrado'}.`
                : 'A ativação exige motivo e identificação do responsável. A liberação exige confirmação explícita, motivo da liberação e código de autorização.';
            document.getElementById('securityRestrictionReasonLabel').textContent = active ? 'Motivo / condição de liberação' : 'Motivo da interdição';
            document.getElementById('securityRestrictionReasonField').value = '';
            document.getElementById('securityRestrictionOperatorField').value = governanceSettings.currentOperator || '';
            document.getElementById('securityRestrictionReleaseFields').style.display = active ? 'block' : 'none';
            document.getElementById('securityRestrictionConfirmReleaseField').checked = false;
            document.getElementById('securityRestrictionCodeField').value = '';
            document.getElementById('securityRestrictionSubmitBtn').textContent = active ? '🔓 Confirmar liberação' : '🚫 Confirmar interdição';
            document.getElementById('securityRestrictionSubmitBtn').className = active ? 'btn btn-success' : 'btn btn-danger';
            modal.classList.add('open');
            setTimeout(() => document.getElementById('securityRestrictionReasonField').focus(), 60);
        }

        function closeFurnaceRestrictionModal() {
            document.getElementById('securityRestrictionModal')?.classList.remove('open');
        }

        async function submitFurnaceRestrictionChange() {
            const furnace = document.getElementById('securityRestrictionFurnaceField').value;
            const current = getRestrictedFurnaceState(furnace);
            const isRelease = Boolean(current?.active);
            const reason = document.getElementById('securityRestrictionReasonField').value.trim();
            const operator = document.getElementById('securityRestrictionOperatorField').value.trim();
            if (!reason || reason.length < 8) { showToast('Informe um motivo detalhado (mínimo de 8 caracteres).'); return; }
            if (!operator || operator.length < 3) { showToast('Informe quem está realizando a interdição ou liberação.'); return; }
            if (isRelease) {
                if (!document.getElementById('securityRestrictionConfirmReleaseField').checked) {
                    showToast('Marque a confirmação explícita de liberação para continuar.'); return;
                }
                const releaseCode = document.getElementById('securityRestrictionCodeField').value.trim();
                if (releaseCode.length < 4) { showToast('Informe o código de autorização (mín. 4 caracteres).'); return; }
                const releaseCheck = await window.FB.verifyOrDefine(releaseCode);
                if (!releaseCheck.ok) { showToast('Código de autorização incorreto. A interdição foi mantida.'); return; }
            }
            const now = new Date().toISOString();
            const next = { ...restrictedFurnaceStates };
            next[furnace] = {
                ...(current || {}),
                active: !isRelease,
                reason,
                updatedAt: now,
                updatedBy: operator,
                ...(isRelease
                    ? { releasedAt: now, releasedBy: operator }
                    : { blockedAt: now, blockedBy: operator, releasedAt: '', releasedBy: '' })
            };
            persistRestrictedFurnaceStates(next, true, { authorizedReleaseFurnace: isRelease ? furnace : '' });
            appendAuditEvent(isRelease ? 'ACESSO PROIBIDO REMOVIDO' : 'ACESSO PROIBIDO ATIVADO', 'Segurança / Forno', furnace,
                `${isRelease ? 'Liberação' : 'Interdição'} do ${furnace}. Motivo: ${reason}. Responsável: ${operator}.`,
                { operator, furnace, active: !isRelease, reason, updatedAt: now });
            scheduleAutomaticBackup(isRelease ? `Liberação de acesso ${furnace}` : `Interdição de acesso ${furnace}`);
            closeFurnaceRestrictionModal();
            renderBoard();
            if (document.getElementById('dashboardModal')?.classList.contains('open')) renderDashboard();
            showToast(isRelease ? `✅ Acesso ao ${furnace} liberado com registro de segurança.` : `🚫 ${furnace} interditado. Motivo e responsável registrados.`);
        }

        function buildProhibitedSignMarkup(furnaceCode) {
            return `
                <div
                    class="prohibited-sign-plaque"
                    onclick="openFurnaceRestrictionModal(${escapeJSAttribute(furnaceCode)}, event)"
                    title="${escapeHTML((getRestrictedFurnaceState(furnaceCode)?.reason || 'Acesso proibido') + (getRestrictedFurnaceState(furnaceCode)?.blockedAt ? ` • há ${Math.max(0, Math.floor((Date.now() - Date.parse(getRestrictedFurnaceState(furnaceCode).blockedAt)) / 86400000))} dia(s)` : ''))}. Clique para revisar a interdição/liberação."
                    role="button"
                    aria-label="Aviso Acesso proibido em ${escapeHTML(furnaceCode)}"
                >
                    <span class="sign-remove-chip" aria-hidden="true">✕</span>
                    <div class="sign-top-bar">AVISO</div>
                    <div class="sign-mid-area">
                        <svg width="32" height="32" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                            <circle cx="32" cy="18" r="4.5" fill="#1e2328" />
                            <path d="M29 24 L37 25 L41 34 L38 35.5 L35.5 29.5 L34.5 37 L40 48 L36 49 L31.5 39.5 L27 49 L23.5 47.5 L28 36.5 L28.5 29 L23 32 L21.5 29 L29 24 Z" fill="#1e2328" />
                            <circle cx="32" cy="32" r="24" fill="none" stroke="#cf142b" stroke-width="5.5" />
                            <line x1="15" y1="15" x2="49" y2="49" stroke="#cf142b" stroke-width="5.5" stroke-linecap="round" />
                        </svg>
                    </div>
                    <div class="sign-bottom-bar">Acesso<br>proibido</div>
                </div>
            `;
        }

        /* ----------------------------------------------------------------------
           6. NAVEGAÇÃO, FILTROS, BUSCA E RENDERIZAÇÃO DOS QUADROS
           ---------------------------------------------------------------------- */
        function onSearchInput() {
            const input = document.getElementById('searchInput');
            const clearBtn = document.getElementById('searchClearBtn');
            if (clearBtn && input) {
                clearBtn.classList.toggle('visible', input.value.length > 0);
            }
            renderBoard();
        }

        function clearSearchInput() {
            const input = document.getElementById('searchInput');
            if (input) {
                input.value = '';
                input.focus();
            }
            onSearchInput();
        }

        function updateFilterPillsUI() {
            const isMain = activeBoard === 'main';
            const isDaily = activeBoard === 'daily';
            const pills = document.querySelector('.filter-pills');
            const kpis = document.querySelector('.kpi-strip');
            const search = document.getElementById('searchInput');
            if (pills) pills.style.display = isMain ? 'flex' : 'none';
            if (kpis) kpis.style.display = (isMain || isDaily) ? 'flex' : 'none';
            if (search) {
                const placeholders = {
                    main: 'Buscar forno, demanda ou responsável...',
                    daily: 'Buscar atividade, disciplina ou responsável...',
                    production: 'Buscar dia, disciplina, demanda ou responsável...',
                    communications: 'Buscar comunicação ou responsável...'
                };
                search.placeholder = placeholders[activeBoard] || placeholders.main;
            }
            const pillOverdue = document.getElementById('pill-overdue');
            const pillRestricted = document.getElementById('pill-restricted');
            const pillDischarge = document.getElementById('pill-discharge');
            if (pillOverdue) pillOverdue.classList.toggle('hidden-pill', !isMain);
            if (pillRestricted) pillRestricted.classList.toggle('hidden-pill', !isMain);
            if (pillDischarge) pillDischarge.classList.toggle('hidden-pill', !isMain);
            ['all', 'overdue', 'restricted', 'discharge'].forEach(key => {
                const btn = document.getElementById('pill-' + key);
                if (btn) btn.classList.toggle('active', isMain && key === activeStatusFilter);
            });
        }

        function switchBoard(target) {
            const allowed = ['main', 'daily', 'production', 'communications'];
            activeBoard = allowed.includes(target) ? target : 'main';
            activeStatusFilter = 'all';
            const wrappers = {
                main: document.getElementById('mainBoardWrap'),
                daily: document.getElementById('dailyBoardWrap'),
                production: document.getElementById('productionBoardWrap'),
                communications: document.getElementById('communicationsBoardWrap')
            };
            Object.entries(wrappers).forEach(([key, element]) => {
                if (!element) return;
                const visible = key === activeBoard;
                element.classList.toggle(key === 'main' ? 'hidden' : 'active', visible ? false : true);
                if (key !== 'main') element.classList.toggle('active', visible);
            });
            const activeWrapper = wrappers[activeBoard];
            if (activeWrapper) {
                activeWrapper.classList.remove('board-panel-enter');
                void activeWrapper.offsetWidth;
                activeWrapper.classList.add('board-panel-enter');
            }
            const tabIds = {
                main: 'tabMainBoard', daily: 'tabDailyBoard',
                production: 'tabProductionBoard', communications: 'tabCommunicationsBoard'
            };
            Object.entries(tabIds).forEach(([key, id]) => {
                const tab = document.getElementById(id);
                if (!tab) return;
                tab.classList.remove('active', 'active-daily', 'active-extra');
                if (key === activeBoard) {
                    tab.classList.add(key === 'main' ? 'active' : (key === 'daily' ? 'active-daily' : 'active-extra'));
                }
            });
            const hint = document.getElementById('boardHintText');
            const hints = {
                main: '💡 <strong>Quadro Principal:</strong> Arraste post-its entre fornos. Células com destaque verde indicam descarga programada para a data selecionada no Dashboard; esse alerta pode ser desativado em Configurações. Clique no cartão para editar e use 🚫 para sinalizar acesso proibido.',
                daily: '💡 <strong>Plano do Dia:</strong> Arraste post-its entre as disciplinas. Abra a atividade para marcar Concluído e arquivar.',
                production: '💡 <strong>Kanban de Produção:</strong> Organize as demandas por dia da semana e disciplina. Arraste os post-its entre as células ou use + para cadastrar.',
                communications: '💡 <strong>Comunicações:</strong> Mural de avisos e recados. Use “Nova Comunicação” para acrescentar um post-it.'
            };
            if (hint) hint.innerHTML = hints[activeBoard];
            updateFilterPillsUI();
            renderBoard();
        }

        function setStatusFilter(status) {
            if ((status === 'restricted' || status === 'overdue' || status === 'discharge') && activeBoard !== 'main') switchBoard('main');
            activeStatusFilter = ['all', 'overdue', 'restricted', 'discharge'].includes(status) ? status : 'all';
            updateFilterPillsUI();
            renderBoard();
        }

        function getActiveMainNotes() {
            return notes.filter(n => !n.archived && !n.completed && !n.inDailyPlan && !n.inProductionPlan && !n.inCommunicationBoard);
        }

        function getActiveDailyNotes() {
            return notes.filter(n => !n.archived && !n.completed && n.inDailyPlan && !n.inProductionPlan && !n.inCommunicationBoard);
        }

        function getActiveKanbanLinkedNotes() {
            return notes.filter(n => n.inProductionPlan && !n.completed && !n.archived);
        }

        function getActiveCommunicationLinkedNotes() {
            return notes.filter(n => n.inCommunicationBoard && !n.completed && !n.archived);
        }

        function getTrackedFurnaceOpenNotes() {
            return [...getActiveMainNotes(), ...getActiveKanbanLinkedNotes(), ...getActiveCommunicationLinkedNotes()];
        }

        function getFilteredDailyNotes() {
            const date = document.getElementById('dailyPlanDateFilter')?.value || '';
            const shift = document.getElementById('dailyPlanShiftFilter')?.value || 'all';
            return getActiveDailyNotes().filter(n => (!date || (n.plannedFor || n.date) === date) && (shift === 'all' || (n.shift || 'TURMA A') === shift));
        }

        function matchesSearch(note, query) {
            if (!query) return true;
            const hay = `${note.furnace} ${note.furnace ? getFurnaceTypeLabel(note.furnace) : ''} ${note.text} ${note.responsible} ${note.dailySector} ${getTurmaDisplayLabel(note.shift)} ${formatDateBR(note.date)}`.toLowerCase();
            return hay.includes(query);
        }

        function renderPostitHTML(note, isDailyView) {
            const dl = getDeadlineInfo(note);
            const classes = ['postit'];
            // Os post-its mantêm sempre a aparência amarela, inclusive quando vencidos.
            if (!isDailyView && dl.isOverdue) classes.push('postit-overdue');

            const originTag = isDailyView && note.furnace
                ? `<span class="postit-origin-tag">${escapeHTML(note.furnace)}</span>`
                : '';
            const overdueTag = !isDailyView && dl.isOverdue
                ? `<span class="postit-overdue-badge" title="Vencido há ${dl.daysElapsed} dia(s)">!${dl.limit}D</span>`
                : '';
            const notifiedTag = !isDailyView && note.notifiedOverdue
                ? `<span class="postit-notified-badge" title="Alerta por e-mail encaminhado">✉</span>`
                : '';
            const topTagsHTML = (originTag || overdueTag || notifiedTag)
                ? `<div class="postit-top-tags"><div>${originTag}</div><div style="display:flex;align-items:center;gap:3px;">${notifiedTag}${overdueTag}</div></div>`
                : '';

            const tooltipDeadline = isDailyView
                ? 'Prazo do Quadro Principal suspenso enquanto a atividade está no Plano do Dia'
                : (dl.isOverdue
                    ? `⚠️ VENCIDO (${dl.daysElapsed} dias desde ${formatDateBR(note.date)})`
                    : `Prazo: ${Math.max(0, dl.daysRemaining)} dia(s) restante(s)`);
            const dailyScheduleTip = isDailyView ? `\nPlanejado para: ${formatDateBR(note.plannedFor || note.date)}` : '';
            const turmaTip = `\nTurma: ${note.shift ? getTurmaDisplayLabel(note.shift) : 'Não informada'}`;
            const tooltip = `${note.furnace ? note.furnace + ' • ' : ''}${note.text}\nResponsável: ${note.responsible || 'Não informado'}\nData: ${formatDateBR(note.date)}${turmaTip}${dailyScheduleTip}\n${tooltipDeadline}`;

            return `
                <div
                    class="${classes.join(' ')}"
                    role="button"
                    tabindex="0"
                    aria-label="${escapeHTML(`Abrir post-it ${note.furnace ? note.furnace + ' - ' : ''}${note.text}`)}"
                    draggable="true"
                    ondragstart="onNoteDragStart(event, ${escapeJSAttribute(note.id)})"
                    ondragend="onNoteDragEnd(event)"
                    onclick="openEditNoteModal(${escapeJSAttribute(note.id)}, ${escapeJSAttribute(isDailyView ? 'daily' : 'main')})"
                    onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}"
                    title="${escapeHTML(tooltip)}"
                >
                    ${topTagsHTML}
                    <div class="postit-text">${escapeHTML(note.text)}</div>
                    <div class="postit-footer">
                        <span class="postit-resp">${escapeHTML(note.responsible || '—')}</span>
                        <span>${formatDateBR(isDailyView ? (note.plannedFor || note.date) : note.date).slice(0, 5)}${note.shift ? ` • ${escapeHTML(getTurmaDisplayLabel(note.shift))}` : ' • —'}</span>
                    </div>
                </div>
            `;
        }

        function renderBoard() {
            const query = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
            const days = getDeadlineDays();

            const activeMain = getActiveMainNotes();
            const activeDaily = getActiveDailyNotes();
            const trackedFurnaceNotes = getTrackedFurnaceOpenNotes();
            const overdueMain = trackedFurnaceNotes.filter(n => getDeadlineInfo(n).isOverdue);

            // Contadores e KPIs
            document.getElementById('badgeMainCount').textContent = activeMain.length;
            document.getElementById('badgeDailyCount').textContent = activeDaily.length;
            document.getElementById('kpiActiveMain').textContent = activeMain.length;
            document.getElementById('kpiActiveDaily').textContent = activeDaily.length;
            document.getElementById('kpiOverdue').textContent = overdueMain.length;
            document.getElementById('kpiDeadlineLabel').textContent = `${days}d`;
            document.getElementById('bannerDeadlineDays').textContent = days;

            // Uma demanda continua ocupando a carteira do forno mesmo quando
            // foi movida para o Plano do Dia; não conte esse forno como livre.
            const occupiedFurnaces = new Set([...activeMain, ...activeDaily, ...getActiveKanbanLinkedNotes(), ...getActiveCommunicationLinkedNotes()].map(n => n.furnace).filter(Boolean));
            const namedFurnaces = ALL_SLOTS.filter(s => s.isFurnace);
            let freeCount = 0;
            namedFurnaces.forEach(s => {
                if (!occupiedFurnaces.has(s.code) && !restrictedFurnaces.includes(s.code)) freeCount++;
            });
            document.getElementById('kpiFreeFurnaces').textContent = `${freeCount}/${namedFurnaces.length}`;

            const restrictedCount = restrictedFurnaces.length;
            document.getElementById('kpiRestricted').textContent = restrictedCount;
            document.getElementById('count-restricted').textContent = restrictedCount;

            const currentPool = activeBoard === 'daily' ? activeDaily : (activeBoard === 'main' ? activeMain : []);
            document.getElementById('count-all').textContent = currentPool.length;
            document.getElementById('count-overdue').textContent = overdueMain.length;
            const scheduledTodayCount = getScheduledFurnacesForDate(dischargeScheduleSelectedDate || getTodayISO()).length;
            const dischargeCountEl = document.getElementById('count-discharge');
            if (dischargeCountEl) dischargeCountEl.textContent = scheduledTodayCount;

            // Alertas operacionais aparecem apenas no Quadro Principal.
            const banner = document.getElementById('overdueBanner');
            const bannerList = document.getElementById('overdueBannerList');
            if (overdueMain.length > 0) {
                const uniqueFurnaces = [...new Set(overdueMain.map(n => n.furnace || 'Sem forno'))];
                bannerList.textContent = `${overdueMain.length} ação(ões) vencida(s) em: ${uniqueFurnaces.join(', ')}`;
                banner.classList.toggle('visible', activeBoard === 'main');
            } else {
                banner.classList.remove('visible');
            }

            renderMainGrid(activeMain, query, days);
            renderDailyGrid(activeDaily, query);
            renderExtraBoards(query);
        }

        function renderMainGrid(activeMain, query, days) {
            const grid = document.getElementById('boardGrid');
            if (!grid) return;

            const scheduleDate = dischargeScheduleSelectedDate || getTodayISO();
            const scheduledFurnaces = new Set(getScheduledFurnacesForDate(scheduleDate));
            const filtered = activeMain.filter(n => {
                if (!matchesSearch(n, query)) return false;
                if (activeStatusFilter === 'overdue' && !getDeadlineInfo(n).isOverdue) return false;
                if (activeStatusFilter === 'discharge' && !scheduledFurnaces.has(n.furnace)) return false;
                return true;
            });

            const unit = days === 1 ? 'dia' : 'dias';
            let html = '';

            for (let r = 0; r < BOARD_ROWS; r++) {
                for (let c = 0; c < 4; c++) {
                    const slot = BOARD_MATRIX[r][c];
                    const cellNotes = filtered.filter(n => n.furnace === slot.code);
                    const cellHasOverdue = cellNotes.some(n => getDeadlineInfo(n).isOverdue);
                    const isRestricted = restrictedFurnaces.includes(slot.code);
                    const isDischargeScheduled = Boolean(slot.isFurnace && scheduledFurnaces.has(slot.code));
                    const showDischargeHighlight = Boolean(dischargeCellAlertEnabled && isDischargeScheduled);
                    const filterRestrictedActive = activeStatusFilter === 'restricted';
                    const filterOverdueActive = activeStatusFilter === 'overdue';
                    const filterDischargeActive = activeStatusFilter === 'discharge';

                    const slotCodeMatchesQuery = query && (
                        slot.code.toLowerCase().includes(query) ||
                        (slot.isFurnace && getFurnaceTypeLabel(slot.code).toLowerCase().includes(query)) ||
                        (isRestricted && 'acesso proibido aviso'.includes(query)) ||
                        (isDischargeScheduled && 'descarga programada'.includes(query))
                    );

                    const cellClasses = ['board-cell'];
                    if (cellHasOverdue) cellClasses.push('cell-overdue-alert');
                    if (isRestricted) cellClasses.push('cell-restricted');
                    if (showDischargeHighlight) cellClasses.push('cell-discharge-scheduled');

                    const searchMatchesCell = Boolean(query) && (Boolean(slotCodeMatchesQuery) || cellNotes.length > 0);
                    if (filterRestrictedActive && isRestricted) cellClasses.push('cell-highlighted-restricted');
                    if ((filterRestrictedActive && !isRestricted) || (filterOverdueActive && !cellHasOverdue) || (filterDischargeActive && !isDischargeScheduled) || (query && !searchMatchesCell)) {
                        cellClasses.push('cell-dimmed');
                    }
                    // O destaque da busca não depende do filtro de status ativo.
                    if (searchMatchesCell) cellClasses.push('cell-search-match');

                    const overdueCellTag = cellHasOverdue
                        ? `<span class="cell-overdue-tag" title="Há ação vencida (+${days} ${unit}) neste forno">⚠️ VENCIDO</span>`
                        : '';
                    const notesMarkup = cellNotes.map(n => renderPostitHTML(n, false)).join('');
                    const signMarkup = isRestricted ? buildProhibitedSignMarkup(slot.code) : '';

                    html += `
                        <div
                            class="${cellClasses.join(' ')}"
                            title="${isDischargeScheduled ? `Descarga programada para ${escapeHTML(formatDateBR(scheduleDate))}` : ''}"
                            ondragover="onCellDragOver(event)"
                            ondragleave="onCellDragLeave(event)"
                            ondrop="onCellDrop(event, ${escapeJSAttribute(slot.code)})"
                        >
                            <div class="cell-header">
                                <div class="cell-label-wrap">
                                    ${slot.label ? `<span class="cell-code">${escapeHTML(slot.label)}</span>` : ''}
                                    ${slot.isFurnace ? `<span class="cell-furnace-type">${escapeHTML(getFurnaceTypeLabel(slot.code))}</span>` : ''}
                                    ${overdueCellTag}
                                </div>
                                <div class="cell-header-actions">
                                    <button
                                        type="button"
                                        class="cell-restrict-btn ${isRestricted ? 'active' : ''}"
                                        onclick="toggleFurnaceRestricted(${escapeJSAttribute(slot.code)}, event)"
                                        title="${isRestricted ? 'Remover aviso: Acesso proibido de ' + slot.code : 'Colocar aviso: Acesso proibido em ' + slot.code}"
                                    >🚫</button>
                                    <button
                                        type="button"
                                        class="cell-add-btn"
                                        onclick="openNoteModal(${escapeJSAttribute(slot.code)})"
                                        title="Adicionar post-it em ${slot.code}"
                                    >+</button>
                                </div>
                            </div>
                            <div class="cell-body-layout">
                                <div class="cell-notes-list">
                                    ${notesMarkup}
                                </div>
                                ${signMarkup}
                            </div>
                        </div>
                    `;
                }
            }

            grid.innerHTML = html;
            renderCustomLocationsSection(filtered);
        }

        // Post-its com local digitado (fora dos 48 fixos) não cabem em nenhuma
        // célula do grid: aparecem agrupados por local, abaixo do quadro,
        // com os mesmos filtros/busca aplicados aos post-its do grid.
        function renderCustomLocationsSection(filteredNotes) {
            const section = document.getElementById('customLocationsSection');
            if (!section) return;
            const customNotes = (filteredNotes || []).filter(n => isCustomLocationNote(n));
            if (!customNotes.length) { section.innerHTML = ''; return; }
            const groups = {};
            const order = [];
            customNotes.forEach(n => {
                if (!groups[n.furnace]) { groups[n.furnace] = []; order.push(n.furnace); }
                groups[n.furnace].push(n);
            });
            const groupsHtml = order.map(loc => `
                <div class="custom-location-group">
                    <div class="custom-location-head">
                        <span class="custom-location-name">📍 ${escapeHTML(loc)}</span>
                        <span class="custom-location-count">${groups[loc].length}</span>
                        <button type="button" class="cell-add-btn" onclick="openCustomLocationNoteModal(${escapeJSAttribute(loc)})" title="Adicionar post-it em ${escapeHTML(loc)}">+</button>
                    </div>
                    <div class="custom-location-notes">${groups[loc].map(n => renderPostitHTML(n, false)).join('')}</div>
                </div>`).join('');
            section.innerHTML = `
                <div class="custom-locations-header">
                    <span class="custom-locations-title">📍 Outros locais</span>
                    <button type="button" class="btn btn-outline" onclick="openCustomLocationNoteModal()" title="Criar post-it em um local fora dos fornos fixos">+ Novo post-it em outro local</button>
                </div>
                ${groupsHtml}`;
        }

        function renderDailyGrid(activeDaily, query) {
            const grid = document.getElementById('dailyGrid');
            if (!grid) return;

            const dailyDateFilter = document.getElementById('dailyPlanDateFilter')?.value || '';
            const dailyShiftFilter = document.getElementById('dailyPlanShiftFilter')?.value || 'all';
            const filtered = activeDaily.filter(n => matchesSearch(n, query) &&
                (!dailyDateFilter || (n.plannedFor || n.date) === dailyDateFilter) &&
                (dailyShiftFilter === 'all' || (n.shift || 'TURMA A') === dailyShiftFilter));
            const filterCount = document.getElementById('dailyPlanFilterCount');
            const todayISO = getTodayISO();
            const carryovers = activeDaily.filter(n => (n.plannedFor || n.date) < todayISO);
            if (filterCount) filterCount.textContent = `${filtered.length} de ${activeDaily.length} atividade(s) • ${carryovers.length} pendência(s) de data anterior`;
            const carryButton = document.getElementById('btnCarryForwardDaily');
            if (carryButton) {
                carryButton.style.display = carryovers.length ? 'inline-flex' : 'none';
                carryButton.textContent = `↪ Trazer ${carryovers.length} pendência(s) para hoje`;
                carryButton.disabled = !carryovers.length;
            }
            const gridHtml = DAILY_SECTORS.map(sector => {
                const colNotes = filtered.filter(n => (n.dailySector || 'OPERAÇÃO') === sector);
                const notesMarkup = colNotes.map(n => renderPostitHTML(n, true)).join('');
                const sectorArg = escapeJSAttribute(sector);
                return `
                    <section class="daily-col-slot" aria-label="Disciplina ${escapeHTML(sector)}">
                        <div class="daily-col-label-card">
                            <span class="daily-col-name">${escapeHTML(sector)}</span>
                            <span class="daily-col-count">${colNotes.length}</span>
                        </div>
                        <div
                            class="daily-column"
                            ondragover="onCellDragOver(event)"
                            ondragleave="onCellDragLeave(event)"
                            ondrop="onDailySectorDrop(event, ${sectorArg})"
                        >
                            <div class="daily-col-top">
                                <button
                                    type="button"
                                    class="cell-add-btn"
                                    style="opacity:1;"
                                    onclick="openDailyNoteModal(${sectorArg})"
                                    title="Adicionar post-it em ${escapeHTML(sector)}"
                                >+</button>
                            </div>
                            <div class="daily-notes-wrap">
                                ${notesMarkup}
                            </div>
                        </div>
                    </section>
                `;
            }).join('');

            grid.innerHTML = gridHtml;
        }

        /* ----------------------------------------------------------------------
           PAINÉIS ADICIONAIS: RENDERIZAÇÃO E EDIÇÃO
           ---------------------------------------------------------------------- */
        function extraItemMatches(item, query, board) {
            if (!query) return true;
            const fields = [item.text, item.responsible, item.date, item.location, getTurmaDisplayLabel(item.shift)];
            if (board === 'production') fields.push(item.day, item.sector);
            return fields.join(' ').toLowerCase().includes(query);
        }

        function renderExtraPostit(item, board) {
            const turmaLabel = getTurmaDisplayLabel(item.shift || 'TURMA A');
            const linkedSource = item.sourceNoteId ? notes.find(note => note.id === item.sourceNoteId) : null;
            const linkedDeadline = linkedSource ? getDeadlineInfo(linkedSource) : getDeadlineInfo(item);
            const originMeta = board === 'production' && item.sourceFurnace ? ` • ${item.sourceFurnace}` : '';
            const overdueMeta = board === 'production' && linkedDeadline?.isOverdue ? ` • VENCIDO ${linkedDeadline.daysElapsed}d / ${linkedDeadline.limit}d` : '';
            const communicationDeadlineMeta = board === 'communications' && linkedDeadline?.isOverdue
                ? `<span>⚠ Prazo da ação vencido: ${linkedDeadline.daysElapsed}d / ${linkedDeadline.limit}d</span>`
                : (board === 'communications' && normalizeIndividualDeadlineDays(item.deadlineDays)
                    ? `<span>Prazo da ação: ${linkedDeadline.limit} dias</span>` : '');
            const locationMeta = item.location ? ` • 📍 ${item.location}` : '';
            const metaLeft = board === 'production'
                ? `${item.day} • ${item.sector} • ${turmaLabel}${originMeta}${overdueMeta}${locationMeta}`
                : `${item.responsible || 'Comunicação'} • ${turmaLabel}${locationMeta}`;
            const dateLabel = board === 'production' ? (item.plannedDate || item.date) : item.date;
            const metaRight = formatDateBR(dateLabel);
            const ackList = Array.isArray(item.acknowledgements) ? item.acknowledgements : [];
            const ackCount = ackList.length;
            const expectedReaders = Array.isArray(item.requiredReaders) ? item.requiredReaders : [];
            const confirmedKeys = new Set(ackList.map(a => normalizeKey(a.operator)));
            const pendingReaders = expectedReaders.filter(name => !confirmedKeys.has(normalizeKey(name)));
            const isExpired = board === 'communications' && item.expiresOn && item.expiresOn < getTodayISO();
            const ackLabel = expectedReaders.length ? `Ciência: ${ackCount}/${expectedReaders.length}${pendingReaders.length ? ` • faltam ${pendingReaders.length}` : ' • completa'}` : (ackCount ? `Ciência registrada: ${ackCount}` : 'Público não definido');
            const commMeta = board === 'communications'
                ? `<span>${escapeHTML(ackLabel)}${item.expiresOn ? ` • ${isExpired ? 'EXPIRADO em ' : 'até '}${formatDateBR(item.expiresOn)}` : ''}</span>${communicationDeadlineMeta}` : '';
            const dragAttrs = board === 'production'
                ? `draggable="true" ondragstart="onProductionItemDragStart(event, ${escapeJSAttribute(item.id)})" ondragend="onProductionItemDragEnd(event)"`
                : '';
            const openCall = `openExtraNoteModal(${escapeJSAttribute(board)}, ${escapeJSAttribute(item.id)})`;
            return `
                <article class="extra-postit" role="button" tabindex="0" aria-label="${escapeHTML(`Abrir post-it ${item.text}`)}" ${dragAttrs} onclick="${openCall}" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}" title="${escapeHTML(item.text)}">
                    <div class="extra-postit-text">${escapeHTML(item.text)}</div>
                    <div class="extra-postit-meta">
                        <span>${escapeHTML(metaLeft)}</span>
                        <span>${escapeHTML(metaRight)}</span>
                        ${commMeta}
                    </div>
                </article>
            `;
        }

        function renderProductionBoard(query = '') {
            const grid = document.getElementById('productionGrid');
            if (!grid) return;
            const parts = ['<div class="production-corner" aria-hidden="true"></div>'];
            PRODUCTION_DAYS.forEach(day => parts.push(`<div class="production-day-head">${escapeHTML(day)}</div>`));

            PRODUCTION_SECTORS.forEach(sector => {
                parts.push(`<div class="production-row-label">${escapeHTML(sector)}</div>`);
                PRODUCTION_DAYS.forEach(day => {
                    const selectedWeek = document.getElementById('productionWeekFilter')?.value || '';
                    const selectedShift = document.getElementById('productionShiftFilter')?.value || 'all';
                    const items = productionItems.filter(item => !item.completed && !item.archived && item.day === day && item.sector === sector &&
                        (activeStatusFilter !== 'overdue' || getDeadlineInfo(item).isOverdue || Boolean(item.sourceNoteId && getDeadlineInfo(notes.find(note => note.id === item.sourceNoteId)).isOverdue)) && extraItemMatches(item, query, 'production') &&
                        (!selectedWeek || getISOWeekKey(item.plannedDate || item.date) === selectedWeek) &&
                        (selectedShift === 'all' || (item.shift || 'TURMA A') === selectedShift));
                    const cards = items.map(item => renderExtraPostit(item, 'production')).join('');
                    parts.push(`
                        <section class="production-cell" data-day="${escapeHTML(day)}" data-sector="${escapeHTML(sector)}"
                            ondragover="onProductionItemDragOver(event)" ondragleave="onProductionItemDragLeave(event)"
                            ondrop="onProductionItemDrop(event, ${escapeJSAttribute(day)}, ${escapeJSAttribute(sector)})">
                            <div class="production-cell-tools">
                                <button type="button" class="production-add-btn" onclick="openExtraNoteModal('production', null, ${escapeJSAttribute(day)}, ${escapeJSAttribute(sector)})" title="Adicionar post-it em ${escapeHTML(day)} / ${escapeHTML(sector)}">+</button>
                            </div>
                            <div class="production-notes">${cards}</div>
                        </section>
                    `);
                });
            });
            grid.innerHTML = parts.join('');
            const badge = document.getElementById('badgeProductionCount');
            if (badge) badge.textContent = productionItems.filter(item => !item.completed && !item.archived).length;
            renderProductionWeeklySummary();
        }

        function renderCommunicationsBoard(query = '') {
            const grid = document.getElementById('communicationsGrid');
            if (!grid) return;
            const selectedShift = document.getElementById('communicationsShiftFilter')?.value || 'all';
            const items = communicationItems.filter(item => extraItemMatches(item, query, 'communications') &&
                (selectedShift === 'all' || normalizeTurma(item.shift, 'TURMA A') === selectedShift));
            grid.innerHTML = items.length
                ? items.map(item => renderExtraPostit(item, 'communications')).join('')
                : '<div class="communications-empty">Nenhuma comunicação cadastrada. Clique em “Nova Comunicação” para adicionar o primeiro post-it.</div>';
            const badge = document.getElementById('badgeCommunicationsCount');
            if (badge) badge.textContent = communicationItems.length;
        }

        function renderExtraBoards(query = null) {
            const effectiveQuery = query === null || query === undefined
                ? (document.getElementById('searchInput')?.value || '').trim().toLowerCase()
                : String(query || '').trim().toLowerCase();
            renderProductionBoard(effectiveQuery);
            renderCommunicationsBoard(effectiveQuery);
        }

        function openExtraNoteModal(board, itemId = null, defaultDay = 'SEGUNDA', defaultSector = 'OPERAÇÃO') {
            resetDateProtectionState();
            configureProtectedDateField('extraNoteDateField', 'extraNoteDateUnlockBtn', '');
            configureProtectedDateField('extraProductionPlannedDateField', 'extraProductionPlannedDateUnlockBtn', '');
            const isProduction = board === 'production';
            if (!isProduction && board !== 'communications') return;
            const list = isProduction ? productionItems : communicationItems;
            const existing = itemId ? list.find(item => item.id === itemId) : null;
            if (itemId && !existing) {
                showToast('⚠️ Este post-it não foi encontrado. Atualize o painel e tente novamente.');
                return;
            }
            document.getElementById('extraNoteBoardField').value = board;
            __editingExtraVersion = existing ? (existing.version || 1) : null;
            document.getElementById('extraNoteIdField').value = existing ? existing.id : '';
            document.getElementById('extraNoteModalTitle').textContent = existing
                ? (isProduction ? `Editar Post-it — ${existing.day} / ${existing.sector}` : 'Editar Comunicação')
                : (isProduction ? `Novo Post-it — ${defaultDay} / ${defaultSector}` : 'Nova Comunicação');
            document.getElementById('extraProductionFields').style.display = isProduction ? 'grid' : 'none';
            document.getElementById('extraProductionScheduleFields').style.display = isProduction ? 'block' : 'none';
            document.getElementById('extraCommunicationExpiryFields').style.display = isProduction ? 'none' : 'block';
            document.getElementById('extraCommunicationReadersFields').style.display = isProduction ? 'none' : 'block';
            document.getElementById('extraProductionDayField').value = existing?.day || (PRODUCTION_DAYS.includes(defaultDay) ? defaultDay : 'SEGUNDA');
            document.getElementById('extraProductionSectorField').value = existing?.sector || (PRODUCTION_SECTORS.includes(defaultSector) ? defaultSector : 'OPERAÇÃO');
            document.getElementById('extraNoteDateField').value = existing?.date || getTodayISO();
            configureProtectedDateField('extraNoteDateField', 'extraNoteDateUnlockBtn', existing?.date || '');
            configureProtectedDeadlineField('extraNoteDeadlineDaysField', 'extraNoteDeadlineUnlockBtn', existing ? getDeadlineLimit(existing) : '', Boolean(existing));
            document.getElementById('extraProductionPlannedDateField').value = existing?.plannedDate || (isProduction ? getNextDateForWeekday(defaultDay, document.getElementById('productionWeekFilter')?.value || '') : getTodayISO());
            configureProtectedDateField('extraProductionPlannedDateField', 'extraProductionPlannedDateUnlockBtn', isProduction ? (existing?.plannedDate || '') : '');
            document.getElementById('extraProductionShiftField').value = normalizeTurma(existing?.shift, normalizeTurma(governanceSettings.defaultShift, 'TURMA A'));
            document.getElementById('extraCommunicationExpiryField').value = existing?.expiresOn || '';
            document.getElementById('extraCommunicationReadersField').value = (existing?.requiredReaders || []).join('; ');
            refreshResponsibleDatalist();
            setResponsibleSelectValue('extraNoteResponsibleField', existing?.responsible || '');
            document.getElementById('extraNoteLocationField').value = existing?.location || '';
            document.getElementById('btnDeleteExtraNote').style.display = existing ? 'inline-flex' : 'none';
            const completeBtn = document.getElementById('btnCompleteProduction');
            if (completeBtn) completeBtn.style.display = (isProduction && existing && !existing.completed && !existing.archived) ? 'inline-flex' : 'none';
            document.getElementById('extraNoteTextField').value = existing?.text || '';
            document.getElementById('extraNoteFollowUpField').value = existing?.followUp || '';
            document.getElementById('communicationAckPanel').style.display = (!isProduction && existing) ? 'flex' : 'none';
            document.getElementById('extraActivityRecordPanel').style.display = existing ? 'flex' : 'none';
            if (existing) renderExtraActivityRecord(existing, board);
            if (!isProduction && existing) renderCommunicationAcknowledgements(existing);
            configureExtraTransfer(board, Boolean(existing));
            document.getElementById('extraNoteModal').classList.add('open');
            setTimeout(() => document.getElementById('extraNoteTextField').focus(), 50);
        }

        function configureExtraTransfer(sourceBoard, isExisting) {
            const panel = document.getElementById('extraTransferPanel');
            const targetSelect = document.getElementById('extraTransferTargetField');
            const furnaceSelect = document.getElementById('extraTransferFurnaceField');
            const heading = panel.querySelector('.extra-transfer-heading');
            if (heading) {
                heading.textContent = sourceBoard === 'communications'
                    ? '↗ Encaminhar para: Plano do Dia • Quadro Principal (escolher forno) • Kanban de Produção (dia e disciplina)'
                    : '↗ Encaminhar para: Plano do Dia • Comunicações • Quadro Principal (escolher forno)';
            }
            const allowedTargets = sourceBoard === 'communications'
                ? [
                    ['daily', 'Plano do Dia'],
                    ['main', 'Quadro Principal (escolher forno)'],
                    ['production', 'Kanban de Produção (escolher dia e disciplina)']
                ]
                : [
                    ['daily', 'Plano do Dia'],
                    ['communications', 'Comunicações'],
                    ['main', 'Quadro Principal (escolher forno)']
                ];

            panel.style.display = isExisting ? 'flex' : 'none';
            targetSelect.innerHTML = '<option value="">Selecione o destino...</option>' +
                allowedTargets.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
            targetSelect.value = '';
            if (!furnaceSelect.dataset.populated) {
                const furnaces = ALL_SLOTS.filter(slot => slot.isFurnace);
                furnaceSelect.innerHTML = '<option value="">Selecione o forno...</option>' +
                    furnaces.map(slot => `<option value="${escapeHTML(slot.code)}">${escapeHTML(slot.code)}</option>`).join('');
                furnaceSelect.dataset.populated = '1';
            }
            document.getElementById('extraTransferDailySectorField').value = 'OPERAÇÃO';
            document.getElementById('extraTransferFurnaceField').value = '';
            document.getElementById('extraTransferProductionDayField').value = 'SEGUNDA';
            document.getElementById('extraTransferProductionSectorField').value = 'OPERAÇÃO';
            updateExtraTransferFields();
        }

        function updateExtraTransferFields() {
            const target = document.getElementById('extraTransferTargetField')?.value || '';
            document.getElementById('extraTransferDailyFields').style.display = target === 'daily' ? 'block' : 'none';
            document.getElementById('extraTransferMainFields').style.display = target === 'main' ? 'block' : 'none';
            document.getElementById('extraTransferProductionFields').style.display = target === 'production' ? 'grid' : 'none';
            const btn = document.getElementById('extraTransferSubmitBtn');
            if (btn) btn.disabled = !['daily', 'main', 'production', 'communications'].includes(target);
        }

        function closeExtraNoteModal() {
            document.getElementById('extraNoteModal')?.classList.remove('open');
            resetDateProtectionState();
        }

        function openDeleteExtraNotePasswordModal() {
            const board = document.getElementById('extraNoteBoardField')?.value || '';
            const targetId = document.getElementById('extraNoteIdField')?.value || '';
            if (!['production', 'communications'].includes(board) || !targetId) return;
            const list = board === 'production' ? productionItems : communicationItems;
            const item = list.find(entry => entry.id === targetId);
            if (!item) { showToast('⚠️ Este post-it não foi encontrado para exclusão. Atualize o painel e tente novamente.'); return; }
            const boardLabel = board === 'production' ? 'Kanban de Produção' : 'Comunicações';
            openPasswordModal({
                title: '🔒 Excluir Post-it (Confirmação Local)',
                warningHtml: `Você está prestes a <strong>excluir permanentemente</strong> este post-it do painel <strong>${boardLabel}</strong>:<br><em>"${escapeHTML(item.text)}"</em>${item.sourceNoteId ? '<br><br>A demanda vinculada será devolvida ao Quadro Principal para não perder o controle do forno.' : ''}`,
                confirmLabel: '🗑️ Excluir Post-it',
                onConfirm: () => {
                    const nextNotes = item.sourceNoteId ? notes.map(note => note.id === item.sourceNoteId ? {
                        ...note, inProductionPlan: false, productionItemId: '', inCommunicationBoard: false, communicationItemId: '',
                        inDailyPlan: false, dailySector: '', plannedFor: '', updatedAtISO: new Date().toISOString(), updatedBy: governanceSettings.currentOperator || 'Sistema'
                    } : note) : [...notes];
                    const nextProduction = board === 'production' ? productionItems.filter(entry => entry.id !== targetId) : [...productionItems];
                    const nextCommunications = board === 'communications' ? communicationItems.filter(entry => entry.id !== targetId) : [...communicationItems];
                    if (!persistCrossPanelTransfer(nextNotes, nextProduction, nextCommunications)) return;
                    appendAuditEvent('EXCLUSÃO', boardLabel, targetId, `Post-it excluído.${item.sourceNoteId ? ' Demanda vinculada devolvida ao Quadro Principal.' : ''}`, { sourceNoteId: item.sourceNoteId || '', sourceFurnace: item.sourceFurnace || '' });
                    scheduleAutomaticBackup(`Exclusão de post-it em ${boardLabel}`);
                    closeExtraNoteModal();
                    showToast(`🗑️ Post-it excluído do painel ${boardLabel}.`);
                }
            });
        }

        function saveExtraNoteForm(event) {
            event.preventDefault();
            const board = document.getElementById('extraNoteBoardField').value;
            if (!['production', 'communications'].includes(board)) return;
            const id = document.getElementById('extraNoteIdField').value;
            const rawDate = document.getElementById('extraNoteDateField').value;
            const existingItemForDates = id ? (board === 'production' ? productionItems : communicationItems).find(item => item.id === id) : null;
            if (existingItemForDates && __editingExtraVersion != null && (existingItemForDates.version || 1) !== __editingExtraVersion) {
                if (!confirm('⚠️ Este post-it foi alterado por outra pessoa depois que você abriu a edição (versão ' + (existingItemForDates.version || 1) + '). Salvar agora vai sobrescrever a versão mais recente. Deseja continuar mesmo assim?')) return;
            }
            if (existingItemForDates && !validateProtectedDateChange('extraNoteDateField', existingItemForDates.date, rawDate, 'Data da anotação')) return;
            const date = existingItemForDates && !authorizedDateFields.has('extraNoteDateField') ? existingItemForDates.date : rawDate;
            const responsible = document.getElementById('extraNoteResponsibleField').value.trim();
            const location = normalizeCustomLocation(document.getElementById('extraNoteLocationField').value);
            const text = document.getElementById('extraNoteTextField').value.trim();
            const followUp = document.getElementById('extraNoteFollowUpField').value.trim();
            const operator = governanceSettings.currentOperator || '';
            const rawPlannedDateInput = document.getElementById('extraProductionPlannedDateField').value || date;
            if (existingItemForDates && board === 'production' && existingItemForDates.plannedDate && !validateProtectedDateChange('extraProductionPlannedDateField', existingItemForDates.plannedDate, rawPlannedDateInput, 'Data planejada da produção')) return;
            const plannedDateInput = existingItemForDates && board === 'production' && existingItemForDates.plannedDate && !authorizedDateFields.has('extraProductionPlannedDateField')
                ? existingItemForDates.plannedDate : rawPlannedDateInput;
            const plannedDate = parseISODateToUTC(plannedDateInput) !== null ? plannedDateInput : date;
            const deadlineDaysRaw = document.getElementById('extraNoteDeadlineDaysField').value.trim();
            const requestedDeadlineDays = deadlineDaysRaw ? normalizeIndividualDeadlineDays(deadlineDaysRaw) : getDeadlineDays();
            if (deadlineDaysRaw && requestedDeadlineDays === null) { showToast('O prazo individual deve ser um número inteiro entre 1 e 365 dias.'); return; }
            const previousDeadlineDays = existingItemForDates ? getDeadlineLimit(existingItemForDates) : null;
            if (existingItemForDates && !validateProtectedDeadlineChange('extraNoteDeadlineDaysField', previousDeadlineDays, requestedDeadlineDays, 'Prazo de vencimento')) return;
            const individualDeadlineDays = existingItemForDates && !authorizedDeadlineFields.has('extraNoteDeadlineDaysField')
                ? previousDeadlineDays : requestedDeadlineDays;
            const shift = normalizeTurma(document.getElementById('extraProductionShiftField').value || governanceSettings.defaultShift, 'TURMA A');
            const expiresOn = document.getElementById('extraCommunicationExpiryField').value || '';
            const requiredReaders = splitReaderNames(document.getElementById('extraCommunicationReadersField').value || '');
            if (expiresOn && parseISODateToUTC(expiresOn) === null) { showToast('Informe uma data válida para a validade do comunicado.'); return; }
            if (!date || parseISODateToUTC(date) === null) { showToast('Informe uma data válida para o post-it.'); return; }
            if (!text) { showToast('Preencha a descrição do post-it.'); return; }
            const isProduction = board === 'production';
            const day = document.getElementById('extraProductionDayField').value;
            const sector = document.getElementById('extraProductionSectorField').value;
            if (isProduction && (!PRODUCTION_DAYS.includes(day) || !PRODUCTION_SECTORS.includes(sector))) { showToast('Selecione um dia e uma disciplina válidos.'); return; }
            const list = isProduction ? productionItems : communicationItems;
            const timestamp = getTodayISO();
            const nowISO = new Date().toISOString();
            let savedItem = null;
            if (id) {
                const index = list.findIndex(item => item.id === id);
                if (index < 0) { showToast('⚠️ O post-it foi removido ou não está mais disponível.'); return; }
                const previous = list[index];
                savedItem = normalizeExtraItem({
                    ...previous, date, responsible, text, followUp, location, shift, deadlineDays: individualDeadlineDays,
                    openedDate: previous.sourceNoteId ? date : previous.openedDate,
                    ...(isProduction ? { day, sector, plannedDate } : { expiresOn, requiredReaders }),
                    updatedAt: timestamp, updatedAtISO: nowISO, updatedBy: operator
                }, board);
                list[index] = savedItem;
            } else {
                savedItem = normalizeExtraItem({
                    id: generateId(), date, responsible, text, followUp, location, shift, deadlineDays: individualDeadlineDays, createdAt: timestamp, updatedAt: timestamp,
                    createdAtISO: nowISO, updatedAtISO: nowISO, createdBy: operator, updatedBy: operator,
                    ...(isProduction ? { day, sector, plannedDate, openedDate: date } : { expiresOn, requiredReaders })
                }, board);
                list.push(savedItem);
            }

            // A edição do cartão vinculado também atualiza a demanda original do forno.
            if (savedItem?.sourceNoteId) {
                const sourceNote = notes.find(note => note.id === savedItem.sourceNoteId);
                if (sourceNote) {
                    const nextNotes = notes.map(note => note.id === sourceNote.id ? {
                        ...note, date: savedItem.openedDate || date, responsible, text, followUp, shift,
                        deadlineDays: individualDeadlineDays,
                        furnace: savedItem.sourceFurnace || note.furnace,
                        inProductionPlan: isProduction, productionItemId: isProduction ? savedItem.id : '',
                        inCommunicationBoard: !isProduction, communicationItemId: !isProduction ? savedItem.id : '',
                        inDailyPlan: false, updatedAtISO: nowISO, updatedBy: operator
                    } : note);
                    if (!persistCrossPanelTransfer(nextNotes, productionItems, communicationItems)) return;
                } else {
                    saveExtraBoards(true);
                }
            } else {
                saveExtraBoards(true);
            }
            recordAuthorizedDateChanges([
                { fieldId: 'extraNoteDateField', label: 'Data da anotação', oldValue: existingItemForDates?.date, newValue: date },
                { fieldId: 'extraProductionPlannedDateField', label: 'Data planejada da produção', oldValue: existingItemForDates?.plannedDate, newValue: plannedDate }
            ], id || savedItem.id, isProduction ? 'Kanban de Produção' : 'Comunicações');
            if (existingItemForDates) recordAuthorizedDeadlineChanges([
                { fieldId: 'extraNoteDeadlineDaysField', oldValue: previousDeadlineDays, newValue: individualDeadlineDays }
            ], id || savedItem.id, isProduction ? 'Kanban de Produção' : 'Comunicações');
            appendAuditEvent('EDIÇÃO', isProduction ? 'Kanban de Produção' : 'Comunicações', id || savedItem.id,
                `Post-it atualizado. Responsável: ${responsible || 'não informado'}. Turma: ${getTurmaDisplayLabel(shift)}. Prazo individual: ${individualDeadlineDays || 'padrão configurado'} dia(s).`,
                { sourceNoteId: savedItem?.sourceNoteId || '', sourceFurnace: savedItem?.sourceFurnace || '', shift, deadlineDays: individualDeadlineDays });
            closeExtraNoteModal();
            showToast(isProduction ? '✅ Post-it salvo no Kanban de Produção.' : '✅ Comunicação salva no mural.');
        }

        function migrateLegacyKanbanSourceLinks() {
            const nextNotes = [...notes];
            let changed = false;
            let migrated = 0;
            const usedIds = new Set(nextNotes.map(note => note.id));
            const nextProduction = productionItems.map(item => {
                if (item.sourceNoteId && nextNotes.some(note => note.id === item.sourceNoteId)) return item;
                const originMatch = String(item.sourceFurnace || item.followUp || '').match(/\bFR\s*0?(\d{1,2})\b/i);
                if (!originMatch) return item;
                const furnace = `FR ${String(Number(originMatch[1])).padStart(2, '0')}`;
                if (!ALL_SLOTS.some(slot => slot.isFurnace && slot.code === furnace)) return item;
                let sourceId = String(item.sourceNoteId || `legacy_kanban_${item.id}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
                if (!sourceId) sourceId = `legacy_kanban_${generateId()}`;
                while (usedIds.has(sourceId)) sourceId = `legacy_${sourceId}`.slice(0, 120);
                usedIds.add(sourceId);
                const openedDate = item.openedDate || item.date || getTodayISO();
                const operator = item.createdBy || governanceSettings.currentOperator || 'Migração automática V5.6';
                nextNotes.push(normalizeNote({
                    id: sourceId, furnace, date: openedDate, responsible: item.responsible, text: item.text,
                    inDailyPlan: false, inProductionPlan: !item.completed && !item.archived,
                    productionItemId: item.id, inCommunicationBoard: false, communicationItemId: '',
                    completed: Boolean(item.completed || item.archived), archived: Boolean(item.completed || item.archived),
                    completedAt: item.completedAt || '', completedBy: item.completedBy || '',
                    shift: item.shift, followUp: item.followUp,
                    createdAtISO: item.createdAtISO || `${openedDate}T12:00:00.000Z`,
                    updatedAtISO: item.updatedAtISO || item.createdAtISO || `${openedDate}T12:00:00.000Z`,
                    createdBy: item.createdBy || operator, updatedBy: item.updatedBy || operator
                }));
                changed = true; migrated++;
                return normalizeExtraItem({ ...item, sourceNoteId: sourceId, sourceFurnace: furnace, openedDate }, 'production');
            });
            if (!changed) return 0;
            if (!persistCrossPanelTransfer(nextNotes, nextProduction, communicationItems)) return 0;
            appendAuditEvent('RECUPERAÇÃO DE VÍNCULOS', 'Kanban de Produção', '',
                `${migrated} demanda(s) transferida(s) em versão anterior foram religadas ao forno de origem para recuperar Histórico e indicadores.`,
                { migrated, sourceVersion: 'V5.5' });
            scheduleAutomaticBackup('Migração de vínculos antigos do Kanban');
            return migrated;
        }

        function completeProductionItemFromModal() {
            const board = document.getElementById('extraNoteBoardField')?.value || '';
            const id = document.getElementById('extraNoteIdField')?.value || '';
            if (board !== 'production' || !id) return;
            const item = productionItems.find(entry => entry.id === id);
            if (!item || item.completed || item.archived) return;
            const operator = governanceSettings.currentOperator || '';
            if (!operator.trim()) { showToast('Identifique o operador em Dados & Auditoria → Identificação antes de concluir demandas do Kanban.'); return; }
            if (!confirm(`Confirmar a conclusão da demanda${item.sourceFurnace ? ` do ${item.sourceFurnace}` : ''}? Ela será arquivada no Histórico com data e operador.`)) return;
            const now = new Date().toISOString();
            const completedAt = getTodayISO();
            const nextProduction = productionItems.map(entry => entry.id === id ? {
                ...entry, completed: true, archived: true, completedAt, completedBy: operator,
                updatedAt: completedAt, updatedAtISO: now, updatedBy: operator
            } : entry);
            const nextNotes = notes.map(note => note.id === item.sourceNoteId ? {
                ...note, inProductionPlan: false, productionItemId: '', inCommunicationBoard: false, communicationItemId: '',
                completed: true, archived: true, completedAt, completedBy: operator, updatedAtISO: now, updatedBy: operator
            } : note);
            if (!persistCrossPanelTransfer(nextNotes, nextProduction, communicationItems)) return;
            appendAuditEvent('CONCLUSÃO', 'Kanban de Produção', id,
                `Demanda concluída e arquivada. Forno de origem: ${item.sourceFurnace || 'não informado'}. Data: ${formatDateBR(completedAt)}. Operador: ${operator}.`,
                { operator, sourceNoteId: item.sourceNoteId || '', sourceFurnace: item.sourceFurnace || '', completedAt });
            scheduleAutomaticBackup('Conclusão de demanda no Kanban');
            closeExtraNoteModal();
            renderExtraBoards();
            if (document.getElementById('tableModal')?.classList.contains('open')) renderHistoryTable();
            if (document.getElementById('dashboardModal')?.classList.contains('open')) renderDashboard();
            showToast('✅ Demanda concluída e arquivada no Histórico.');
        }

        function getNextDateForWeekday(dayName, weekKey = '') {
            const map = { 'DOMINGO':0,'SEGUNDA':1,'TERÇA':2,'QUARTA':3,'QUINTA':4,'SEXTA':5,'SÁBADO':6 };
            const target = map[String(dayName || '').toUpperCase()] ?? 1;
            const match = /^(\d{4})-W(\d{2})$/.exec(String(weekKey || ''));
            if (match) {
                const year = Number(match[1]);
                const week = Number(match[2]);
                const jan4 = new Date(Date.UTC(year, 0, 4));
                const jan4MondayOffset = (jan4.getUTCDay() + 6) % 7;
                const monday = new Date(Date.UTC(year, 0, 4 - jan4MondayOffset + (week - 1) * 7));
                const d = new Date(monday.getTime() + ((target + 6) % 7) * 86400000);
                return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;
            }
            // Sem semana selecionada, o calendário usa a data local do computador.
            // Não misturar getters UTC com uma data construída em horário local (evita +1 dia após 21h no Brasil).
            const d = new Date();
            const delta = (target - d.getDay() + 7) % 7;
            d.setDate(d.getDate() + delta);
            return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
        }

        function getISOWeekKey(dateISO) {
            const stamp = parseISODateToUTC(dateISO);
            if (stamp === null) return '';
            const d = new Date(stamp);
            const day = (d.getUTCDay() + 6) % 7;
            d.setUTCDate(d.getUTCDate() - day + 3);
            const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
            const firstDay = (firstThursday.getUTCDay() + 6) % 7;
            firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDay + 3);
            const week = 1 + Math.round((d - firstThursday) / 604800000);
            return `${d.getUTCFullYear()}-W${String(week).padStart(2,'0')}`;
        }

        function getISOWeekOffset(weekKey, offsetWeeks) {
            const match = /^(\d{4})-W(\d{2})$/.exec(String(weekKey || ''));
            if (!match) return '';
            const year = Number(match[1]);
            const week = Number(match[2]);
            const jan4 = new Date(Date.UTC(year, 0, 4));
            const weekday = (jan4.getUTCDay() + 6) % 7;
            const monday = new Date(jan4.getTime() - weekday * 86400000 + (week - 1) * 7 * 86400000 + offsetWeeks * 7 * 86400000);
            const iso = `${monday.getUTCFullYear()}-${String(monday.getUTCMonth()+1).padStart(2,'0')}-${String(monday.getUTCDate()).padStart(2,'0')}`;
            return getISOWeekKey(iso);
        }

        function renderProductionWeeklySummary() {
            const host = document.getElementById('productionWeeklySummary');
            if (!host) return;
            const selected = document.getElementById('productionWeekFilter')?.value || getISOWeekKey(getTodayISO());
            const shift = document.getElementById('productionShiftFilter')?.value || 'all';
            const prev = getISOWeekOffset(selected, -1);
            const matches = (week) => productionItems.filter(item => !item.completed && !item.archived && getISOWeekKey(item.plannedDate || item.date) === week && (shift === 'all' || (item.shift || 'TURMA A') === shift));
            const currentRows = matches(selected);
            const previousRows = matches(prev);
            const delta = currentRows.length - previousRows.length;
            const deltaLabel = delta > 0 ? `+${delta} em relação à semana anterior` : (delta < 0 ? `${delta} em relação à semana anterior` : 'mesmo volume da semana anterior');
            const bySector = PRODUCTION_SECTORS.map(sector => ({sector, count:currentRows.filter(item => item.sector === sector).length})).filter(row => row.count);
            host.innerHTML = `<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;"><strong>📅 Comparativo de planejamento semanal</strong><span class="governance-muted">${escapeHTML(selected)} • ${escapeHTML(shift === 'all' ? 'Todas as turmas' : getTurmaDisplayLabel(shift))}</span></div><div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:6px;"><span>Semana selecionada: <strong>${currentRows.length}</strong> item(ns)</span><span>Semana anterior (${escapeHTML(prev)}): <strong>${previousRows.length}</strong></span><span style="color:${delta > 0 ? '#b45309' : (delta < 0 ? '#047857' : '#475569')};font-weight:800;">${escapeHTML(deltaLabel)}</span></div><div class="dash-legend" style="margin-top:5px;">${bySector.length ? bySector.map(row => `<span class="activity-meta-chip">${escapeHTML(row.sector)}: ${row.count}</span>`).join(' ') : 'Nenhum item planejado para a semana selecionada.'}</div>`;
        }

        function buildDailyClosureSummary(date, shift) {
            const selectedDate = parseISODateToUTC(date) !== null ? date : getTodayISO();
            const selectedShift = shift || 'all';
            const items = notes.filter(n => n.inDailyPlan && (n.plannedFor || n.date) === selectedDate && (selectedShift === 'all' || (n.shift || 'TURMA A') === selectedShift));
            const completed = items.filter(n => n.completed || n.archived);
            const pending = items.filter(n => !(n.completed || n.archived));
            const rate = items.length ? Math.round(completed.length / items.length * 100) : 0;
            const lines = [
                `RESUMO DE ENCERRAMENTO — PLANO DO DIA`,
                `UPE FAZENDINHA | Data: ${formatDateBR(selectedDate)} | Turma: ${selectedShift === 'all' ? 'Todos' : getTurmaDisplayLabel(selectedShift)}`,
                '============================================================',
                `Planejadas: ${items.length} | Concluídas: ${completed.length} | Pendentes: ${pending.length} | Conclusão: ${rate}%`,
                ''
            ];
            DAILY_SECTORS.forEach(sector => {
                const group = items.filter(n => (n.dailySector || 'OPERAÇÃO') === sector);
                lines.push(`${sector} — ${group.length} atividade(s)`);
                if (!group.length) lines.push('  - Sem atividades planejadas.');
                group.forEach(item => lines.push(`  - [${item.completed || item.archived ? 'CONCLUÍDA' : 'PENDENTE'}] ${item.text}${item.furnace ? ` [${item.furnace}]` : ''}${item.responsible ? ` | Resp.: ${item.responsible}` : ''}${item.shift ? ` | ${getTurmaDisplayLabel(item.shift)}` : ''}${item.completedAt ? ` | Conclusão: ${formatDateBR(item.completedAt)}` : ''}`));
                lines.push('');
            });
            lines.push('Atenciosamente,', 'Gestão Estrutural — UPE Fazendinha | ArcelorMittal');
            return { text: lines.join('\n'), planned: items.length, completed: completed.length, pending: pending.length, rate };
        }

        function refreshDailyClosureSummary() {
            const date = document.getElementById('dailyClosureDateField')?.value || getTodayISO();
            const shift = document.getElementById('dailyClosureShiftField')?.value || 'all';
            const summary = buildDailyClosureSummary(date, shift);
            const textField = document.getElementById('dailyClosureTextField');
            if (textField) textField.value = summary.text;
            const metrics = document.getElementById('dailyClosureMetrics');
            if (metrics) metrics.innerHTML = `<div class="governance-stat"><span>Planejadas</span><strong>${summary.planned}</strong></div><div class="governance-stat"><span>Concluídas</span><strong style="color:#047857;">${summary.completed}</strong></div><div class="governance-stat"><span>Pendentes</span><strong style="color:#b45309;">${summary.pending}</strong></div><div class="governance-stat"><span>Taxa de conclusão</span><strong>${summary.rate}%</strong></div>`;
        }

        function openDailyClosureModal() {
            document.getElementById('dailyClosureDateField').value = document.getElementById('dailyPlanDateFilter')?.value || getTodayISO();
            document.getElementById('dailyClosureShiftField').value = document.getElementById('dailyPlanShiftFilter')?.value || 'all';
            refreshDailyClosureSummary();
            document.getElementById('dailyClosureModal').classList.add('open');
        }
        function closeDailyClosureModal() { document.getElementById('dailyClosureModal')?.classList.remove('open'); }
        async function copyDailyClosureSummary() {
            const text = document.getElementById('dailyClosureTextField')?.value || '';
            try { await navigator.clipboard.writeText(text); showToast('📋 Resumo de encerramento copiado.'); }
            catch (error) { const field = document.getElementById('dailyClosureTextField'); field.focus(); field.select(); document.execCommand('copy'); showToast('📋 Resumo de encerramento copiado.'); }
        }
        function downloadDailyClosureSummary() {
            const text = document.getElementById('dailyClosureTextField')?.value || '';
            const date = document.getElementById('dailyClosureDateField')?.value || getTodayISO();
            const blob = new Blob([text], {type:'text/plain;charset=utf-8'});
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = `UPE_Fazendinha_Resumo_Encerramento_${date}.txt`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
            showToast('📄 Resumo de encerramento exportado.');
        }

        function carryForwardOldDailyNotes() {
            const today = getTodayISO();
            const overdueItems = getActiveDailyNotes().filter(n => (n.plannedFor || n.date) < today);
            if (!overdueItems.length) {
                showToast('Não há atividades de dias anteriores para replanejar.');
                return;
            }
            const confirmed = confirm(`Serão replanejadas ${overdueItems.length} atividade(s) de datas anteriores para ${formatDateBR(today)}. O turno e a disciplina serão mantidos. Deseja continuar?`);
            if (!confirmed) return;
            const ids = new Set(overdueItems.map(n => n.id));
            saveNotes(notes.map(n => ids.has(n.id) ? { ...n, plannedFor: today, updatedAtISO: new Date().toISOString() } : n));
            appendAuditEvent('REPLANEJAMENTO EM LOTE', 'Plano do Dia', '', `${overdueItems.length} atividade(s) pendente(s) foram trazidas para ${formatDateBR(today)}.`);
            renderBoard();
            showToast(`✅ ${overdueItems.length} atividade(s) replanejada(s) para hoje.`);
        }

        function clearDailyPlanFilters() {
            const date = document.getElementById('dailyPlanDateFilter');
            const shift = document.getElementById('dailyPlanShiftFilter');
            if (date) date.value = '';
            if (shift) shift.value = 'all';
            renderBoard();
        }

        function clearProductionFilters() {
            const week = document.getElementById('productionWeekFilter');
            const shift = document.getElementById('productionShiftFilter');
            if (week) week.value = '';
            if (shift) shift.value = 'all';
            renderExtraBoards();
        }

        function renderCommunicationAcknowledgements(item) {
            const list = document.getElementById('communicationAckList');
            if (!list) return;
            const acknowledgements = Array.isArray(item.acknowledgements) ? item.acknowledgements : [];
            const expected = splitReaderNames(item.requiredReaders || []);
            const confirmed = new Set(acknowledgements.map(a => normalizeKey(a.operator)));
            const pending = expected.filter(name => !confirmed.has(normalizeKey(name)));
            const summary = expected.length
                ? `<div style="margin-bottom:6px;font-weight:800;">Confirmados: ${expected.length - pending.length}/${expected.length} • Pendentes: ${pending.length}</div><div style="margin-bottom:6px;color:${pending.length ? '#92400e' : '#047857'};">${pending.length ? `Falta confirmar: ${escapeHTML(pending.join('; '))}` : 'Todos os nomes esperados confirmaram ciência.'}</div>`
                : '<div style="margin-bottom:6px;color:#64748b;">Público esperado não definido. Cadastre os nomes acima para acompanhar pendências individuais.</div>';
            const rows = acknowledgements.slice().sort((a,b) => String(b.at).localeCompare(String(a.at))).map(a =>
                `<div>✓ <strong>${escapeHTML(a.operator)}</strong> • ${escapeHTML(new Date(a.at).toLocaleString('pt-BR'))}</div>`
            ).join('');
            list.innerHTML = summary + (rows || '<div>Nenhuma confirmação registrada.</div>');
        }

        function registerCommunicationAcknowledgement() {
            const id = document.getElementById('extraNoteIdField').value;
            const operator = String(governanceSettings.currentOperator || '').trim();
            if (!operator) {
                showToast('Informe sua identificação em Dados & Auditoria antes de registrar ciência.');
                return;
            }
            const item = communicationItems.find(entry => entry.id === id);
            if (!item) { showToast('Comunicado não encontrado.'); return; }
            const key = normalizeKey(operator);
            item.requiredReaders = splitReaderNames(item.requiredReaders || []);
            if (item.requiredReaders.length && !item.requiredReaders.some(name => normalizeKey(name) === key)) {
                showToast('Seu nome não está na lista de pessoas esperadas para este comunicado. Solicite a atualização do público esperado.');
                return;
            }
            item.acknowledgements = Array.isArray(item.acknowledgements) ? item.acknowledgements : [];
            if (item.acknowledgements.some(a => normalizeKey(a.operator) === key)) {
                showToast('Sua ciência já está registrada neste comunicado.');
                return;
            }
            const at = new Date().toISOString();
            item.acknowledgements.push({ operator, at, deviceId: currentDeviceId });
            item.updatedAtISO = at;
            item.updatedBy = operator;
            saveExtraBoards(true);
            renderCommunicationAcknowledgements(item);
            appendAuditEvent('CIÊNCIA REGISTRADA', 'Comunicações', item.id, `Ciência registrada por ${operator}: ${item.text.slice(0,100)}`);
            showToast('✅ Ciência registrada no comunicado.');
        }

        function renderNoteActivityRecord(note) {
            const panel = document.getElementById('noteActivityRecordPanel');
            if (!panel || !note) return;
            panel.style.display = 'flex';
            const meta = document.getElementById('noteActivityRecordMeta');
            if (meta) meta.textContent = `Criada por ${note.createdBy || 'não identificado'} • ${note.createdAtISO ? new Date(note.createdAtISO).toLocaleString('pt-BR') : formatDateBR(note.date)} | Última alteração: ${note.updatedBy || note.createdBy || 'não identificada'} • ${note.updatedAtISO ? new Date(note.updatedAtISO).toLocaleString('pt-BR') : '—'}${(note.completed || note.archived) ? ` | Concluída por ${note.completedBy || 'não identificado'} em ${formatDateBR(note.completedAt)}` : ''}`;
            const list = document.getElementById('noteActivityRecordList');
            if (!list) return;
            const events = auditLog.filter(e => e.entityId === note.id).slice(-8).reverse();
            list.innerHTML = events.length ? events.map(e => `<div><strong>${escapeHTML(e.action)}</strong> • ${escapeHTML(e.operator)} • ${escapeHTML(new Date(e.at).toLocaleString('pt-BR'))}<br>${escapeHTML(e.description)}</div>`).join('') : '<div>Sem eventos anteriores registrados nesta instalação.</div>';
        }

        function renderExtraActivityRecord(item, board) {
            const meta = document.getElementById('extraActivityRecordMeta');
            if (meta) meta.textContent = `Criada por ${item.createdBy || 'não identificado'} • ${item.createdAtISO ? new Date(item.createdAtISO).toLocaleString('pt-BR') : formatDateBR(item.date)} | Última alteração: ${item.updatedBy || item.createdBy || 'não identificada'} • ${item.updatedAtISO ? new Date(item.updatedAtISO).toLocaleString('pt-BR') : '—'}`;
            const list = document.getElementById('extraActivityRecordList');
            if (!list) return;
            const events = auditLog.filter(e => e.entityId === item.id).slice(-8).reverse();
            list.innerHTML = events.length ? events.map(e => `<div><strong>${escapeHTML(e.action)}</strong> • ${escapeHTML(e.operator)} • ${escapeHTML(new Date(e.at).toLocaleString('pt-BR'))}<br>${escapeHTML(e.description)}</div>`).join('') : '<div>Sem eventos anteriores registrados nesta instalação.</div>';
        }

        function persistCrossPanelTransfer(nextNotes, nextProductionItems, nextCommunicationItems) {
            const normalizedNotes = normalizeNotesList(nextNotes);
            const normalizedProduction = normalizeExtraItemList(nextProductionItems, 'production');
            const normalizedCommunications = normalizeExtraItemList(nextCommunicationItems, 'communications');
            notes = normalizedNotes;
            productionItems = normalizedProduction;
            communicationItems = normalizedCommunications;
            // Uma única atualização multi-caminho no Firebase (atômica).
            if (window.FB) {
                window.FB.update({
                    'panel/notes': cloudMap(notes),
                    'panel/boards/production': cloudMap(productionItems),
                    'panel/boards/communications': cloudMap(communicationItems)
                }).catch(e => {
                    console.warn('Falha ao salvar transferência no Firebase:', e);
                    showToast('❌ Não foi possível salvar a transferência no Firebase. Nenhum post-it foi movido.');
                });
            }
            renderBoard();
            renderExtraBoards();
            if (document.getElementById('dashboardModal')?.classList.contains('open')) renderDashboard();
            return true;
        }

        function transferExtraNoteFromModal() {
            const sourceBoard = document.getElementById('extraNoteBoardField').value;
            const sourceId = document.getElementById('extraNoteIdField').value;
            const targetBoard = document.getElementById('extraTransferTargetField').value;
            const sourceList = sourceBoard === 'production' ? productionItems : (sourceBoard === 'communications' ? communicationItems : null);
            if (!sourceList || !sourceId) { showToast('⚠️ Salve o post-it antes de transferi-lo.'); return; }
            const sourceIndex = sourceList.findIndex(item => item.id === sourceId);
            if (sourceIndex < 0) { showToast('⚠️ Este post-it não foi encontrado no painel de origem.'); return; }
            const allowed = sourceBoard === 'communications' ? ['daily', 'main', 'production'] : ['daily', 'communications', 'main'];
            if (!allowed.includes(targetBoard)) { showToast('Selecione um destino válido para este painel.'); return; }

            const source = sourceList[sourceIndex];
            const rawDate = document.getElementById('extraNoteDateField').value;
            if (!validateProtectedDateChange('extraNoteDateField', source.date, rawDate, 'Data da anotação')) return;
            const date = authorizedDateFields.has('extraNoteDateField') ? rawDate : source.date;
            const responsible = document.getElementById('extraNoteResponsibleField').value.trim();
            const text = document.getElementById('extraNoteTextField').value.trim();
            const baseFollowUp = document.getElementById('extraNoteFollowUpField').value.trim();
            const shift = normalizeTurma(document.getElementById('extraProductionShiftField').value, normalizeTurma(source.shift, 'TURMA A'));
            const deadlineDaysRaw = document.getElementById('extraNoteDeadlineDaysField').value.trim();
            const requestedDeadlineDays = deadlineDaysRaw ? normalizeIndividualDeadlineDays(deadlineDaysRaw) : getDeadlineDays();
            if (deadlineDaysRaw && requestedDeadlineDays === null) { showToast('O prazo individual deve ser um número inteiro entre 1 e 365 dias.'); return; }
            const oldDeadlineDays = getDeadlineLimit(source);
            if (!validateProtectedDeadlineChange('extraNoteDeadlineDaysField', oldDeadlineDays, requestedDeadlineDays, 'Prazo de vencimento')) return;
            const deadlineDays = authorizedDeadlineFields.has('extraNoteDeadlineDaysField') ? requestedDeadlineDays : oldDeadlineDays;
            if (!text) { showToast('Preencha a descrição antes de transferir.'); return; }
            if (parseISODateToUTC(date) === null) { showToast('Informe uma data válida antes de transferir.'); return; }

            const sourceOrigin = source.sourceFurnace || (sourceBoard === 'production' ? `Kanban ${source.day || ''} / ${source.sector || ''}` : 'Comunicações');
            const followUp = appendTransferOrigin(baseFollowUp, sourceOrigin);
            const nextNotes = [...notes];
            const nextProduction = [...productionItems];
            const nextCommunications = [...communicationItems];
            const movedFromName = sourceBoard === 'production' ? 'Kanban de Produção' : 'Comunicações';
            const operator = governanceSettings.currentOperator || '';
            const now = new Date().toISOString();
            const linkedNote = source.sourceNoteId ? nextNotes.find(note => note.id === source.sourceNoteId) : null;
            const newItemId = generateId();
            const targetNotePatch = (patch) => {
                if (!linkedNote) return false;
                const idx = nextNotes.findIndex(note => note.id === linkedNote.id);
                if (idx < 0) return false;
                nextNotes[idx] = { ...nextNotes[idx], date,
                    responsible, text, followUp, shift, deadlineDays, updatedAtISO: now, updatedBy: operator,
                    productionItemId: '', communicationItemId: '', inProductionPlan: false,
                    inCommunicationBoard: false, inDailyPlan: false, ...patch };
                return true;
            };

            if (targetBoard === 'daily') {
                const sector = document.getElementById('extraTransferDailySectorField').value;
                if (!DAILY_SECTORS.includes(sector)) { showToast('Selecione uma disciplina válida para o Plano do Dia.'); return; }
                if (linkedNote) {
                    targetNotePatch({ inDailyPlan: true, dailySector: sector, plannedFor: getTodayISO(), furnace: linkedNote.furnace || source.sourceFurnace || '' });
                } else {
                    nextNotes.push(normalizeNote({ id: generateId(), furnace: source.sourceFurnace || '', date, responsible, text,
                        inDailyPlan: true, dailySector: sector, plannedFor: getTodayISO(), shift, followUp, deadlineDays,
                        completed: false, archived: false, completedAt: '', notifiedOverdue: false,
                        createdAtISO: now, updatedAtISO: now, createdBy: operator, updatedBy: operator }));
                }
            } else if (targetBoard === 'main') {
                const furnace = document.getElementById('extraTransferFurnaceField').value;
                if (!ALL_SLOTS.some(slot => slot.isFurnace && slot.code === furnace)) { showToast('Selecione um dos 38 fornos do Quadro Principal.'); return; }
                if (linkedNote) {
                    targetNotePatch({ furnace, inDailyPlan: false, dailySector: '', plannedFor: '', inProductionPlan: false, productionItemId: '', inCommunicationBoard: false, communicationItemId: '' });
                } else {
                    nextNotes.push(normalizeNote({ id: generateId(), furnace, date, responsible, text, inDailyPlan: false, dailySector: '', shift, followUp, deadlineDays,
                        completed: false, archived: false, completedAt: '', notifiedOverdue: false,
                        createdAtISO: now, updatedAtISO: now, createdBy: operator, updatedBy: operator }));
                }
            } else if (targetBoard === 'production') {
                const day = document.getElementById('extraTransferProductionDayField').value;
                const sector = document.getElementById('extraTransferProductionSectorField').value;
                if (!PRODUCTION_DAYS.includes(day) || !PRODUCTION_SECTORS.includes(sector)) { showToast('Selecione dia e disciplina válidos para o Kanban de Produção.'); return; }
                const selectedWeek = document.getElementById('productionWeekFilter')?.value || '';
                const plannedDate = getNextDateForWeekday(day, selectedWeek);
                if (linkedNote) targetNotePatch({ inProductionPlan: true, productionItemId: newItemId, furnace: linkedNote.furnace || source.sourceFurnace || '', inDailyPlan: false });
                nextProduction.push(normalizeExtraItem({ id: newItemId, date, openedDate: linkedNote?.date || source.openedDate || date,
                    plannedDate, responsible, text, day, sector, shift, followUp, deadlineDays,
                    sourceNoteId: linkedNote?.id || '', sourceFurnace: linkedNote?.furnace || source.sourceFurnace || '',
                    createdAt: getTodayISO(), updatedAt: getTodayISO(), createdAtISO: now, updatedAtISO: now,
                    createdBy: operator, updatedBy: operator }, 'production'));
            } else if (targetBoard === 'communications') {
                const communicationId = newItemId;
                if (linkedNote) targetNotePatch({ inCommunicationBoard: true, communicationItemId: communicationId, inProductionPlan: false, inDailyPlan: false, furnace: linkedNote.furnace || source.sourceFurnace || '' });
                nextCommunications.push(normalizeExtraItem({ id: communicationId, date, responsible, text, shift, followUp, deadlineDays,
                    sourceNoteId: linkedNote?.id || '', sourceFurnace: linkedNote?.furnace || source.sourceFurnace || '',
                    openedDate: linkedNote?.date || source.openedDate || date,
                    createdAt: getTodayISO(), updatedAt: getTodayISO(), createdAtISO: now, updatedAtISO: now,
                    createdBy: operator, updatedBy: operator }, 'communications'));
            }

            // Remove the source card only after destination data and linked lifecycle are ready.
            if (sourceBoard === 'production') {
                const idx = nextProduction.findIndex(item => item.id === sourceId);
                if (idx >= 0) nextProduction.splice(idx, 1);
            } else {
                const idx = nextCommunications.findIndex(item => item.id === sourceId);
                if (idx >= 0) nextCommunications.splice(idx, 1);
            }
            if (!persistCrossPanelTransfer(nextNotes, nextProduction, nextCommunications)) return;
            recordAuthorizedDateChanges([{ fieldId: 'extraNoteDateField', label: 'Data da anotação', oldValue: source.date, newValue: date }], sourceId, movedFromName);
            recordAuthorizedDeadlineChanges([{ fieldId: 'extraNoteDeadlineDaysField', oldValue: oldDeadlineDays, newValue: deadlineDays }], sourceId, movedFromName);
            appendAuditEvent('TRANSFERÊNCIA ENTRE PAINÉIS', `${movedFromName} → ${targetBoard}`, sourceId,
                `Conteúdo atual do formulário transferido. Responsável: ${responsible || 'não informado'}. Origem: ${sourceOrigin}. Vínculo com demanda do forno: ${linkedNote ? linkedNote.id : 'não aplicável'}.`,
                { sourceBoard, targetBoard, sourceId, movedText: text, date, shift, followUp, linkedSourceNoteId: linkedNote?.id || '', sourceFurnace: linkedNote?.furnace || source.sourceFurnace || '' });
            scheduleAutomaticBackup('Transferência entre painéis');
            closeExtraNoteModal();
            switchBoard(targetBoard);
            const destinationName = { daily: 'Plano do Dia', main: 'Quadro Principal', production: 'Kanban de Produção', communications: 'Comunicações' }[targetBoard];
            showToast(`✅ Post-it atualizado e transferido de ${movedFromName} para ${destinationName}.`);
        }

        function onProductionItemDragStart(event, itemId) {
            draggedProductionItemId = itemId;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', itemId);
            event.currentTarget.classList.add('dragging');
        }

        function onProductionItemDragEnd(event) {
            event.currentTarget.classList.remove('dragging');
            draggedProductionItemId = null;
            document.querySelectorAll('.production-cell.drag-over').forEach(el => el.classList.remove('drag-over'));
        }

        function onProductionItemDragOver(event) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            event.currentTarget.classList.add('drag-over');
        }

        function onProductionItemDragLeave(event) {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.classList.remove('drag-over');
        }

        function onProductionItemDrop(event, day, sector) {
            event.preventDefault();
            event.currentTarget.classList.remove('drag-over');
            const id = draggedProductionItemId || event.dataTransfer.getData('text/plain');
            const item = productionItems.find(entry => entry.id === id);
            if (!item || !PRODUCTION_DAYS.includes(day) || !PRODUCTION_SECTORS.includes(sector)) return;
            const itemWeek = getISOWeekKey(item.plannedDate || item.date);
            item.day = day;
            item.sector = sector;
            item.plannedDate = getNextDateForWeekday(day, itemWeek);
            item.updatedAt = getTodayISO();
            draggedProductionItemId = null;
            saveExtraBoards(true);
            showToast(`📌 Post-it movido para ${day} / ${sector}.`);
        }

        /* ----------------------------------------------------------------------
           7. DRAG & DROP (QUADRO PRINCIPAL E PLANO DO DIA)
           ---------------------------------------------------------------------- */
        function onNoteDragStart(event, noteId) {
            draggedNoteId = noteId;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', noteId);
            event.currentTarget.classList.add('dragging');
        }

        function onNoteDragEnd(event) {
            event.currentTarget.classList.remove('dragging');
            draggedNoteId = null;
            document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
        }

        function onCellDragOver(event) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            event.currentTarget.classList.add('drag-over');
        }

        function onCellDragLeave(event) {
            if (!event.currentTarget.contains(event.relatedTarget)) {
                event.currentTarget.classList.remove('drag-over');
            }
        }

        function onCellDrop(event, targetFurnace) {
            event.preventDefault();
            event.currentTarget.classList.remove('drag-over');
            const id = draggedNoteId || event.dataTransfer.getData('text/plain');
            if (!id) return;

            const existing = notes.find(n => n.id === id);
            if (!existing || existing.completed || existing.archived) return;
            // Regra definitiva: depois de entrar no Plano do Dia, não pode retornar ao Quadro Principal.
            // A única saída operacional é concluir, o que arquiva a atividade no Histórico.
            if (existing.inDailyPlan) {
                showToast('⛔ Esta atividade já está no Plano do Dia. Ela só pode sair após ser concluída.');
                return;
            }
            if (existing.furnace === targetFurnace) return;

            saveNotes(notes.map(n => n.id === id
                ? { ...n, furnace: targetFurnace, inDailyPlan: false, dailySector: '' }
                : n));
            showToast(`Post-it movido para ${targetFurnace}!`);
        }

        function onDailySectorDrop(event, targetSector) {
            event.preventDefault();
            event.currentTarget.classList.remove('drag-over');
            const id = draggedNoteId || event.dataTransfer.getData('text/plain');
            if (!id) return;

            const existing = notes.find(n => n.id === id);
            if (!existing || existing.completed || existing.archived) return;
            if (existing.dailySector === targetSector && existing.inDailyPlan) return;

            saveNotes(notes.map(n => n.id === id
                ? { ...n, inDailyPlan: true, dailySector: targetSector }
                : n));
            showToast(`Post-it movido para ${targetSector} no Plano do Dia!`);
        }

        /* ----------------------------------------------------------------------
           8. MODAL DE POST-IT (CRIAÇÃO, EDIÇÃO, CONCLUSÃO E EXCLUSÃO)
           ---------------------------------------------------------------------- */
        function populateFurnaceSelects() {
            const noteSel = document.getElementById('noteFurnaceField');
            const histSel = document.getElementById('histFurnaceFilter');

            let noteOpts = `<option value="">(Sem forno específico / Geral)</option>`;
            let histOpts = `<option value="all">Todos os fornos</option>`;

            ALL_SLOTS.forEach(s => {
                const display = s.label ? s.code : `Área Extra (${s.code})`;
                noteOpts += `<option value="${s.code}">${display}</option>`;
                histOpts += `<option value="${s.code}">${display}</option>`;
            });
            noteOpts += `<option value="${CUSTOM_LOCATION_VALUE}">Outro — digitar local</option>`;

            if (noteSel) noteSel.innerHTML = noteOpts;
            if (histSel) histSel.innerHTML = histOpts;
            refreshResponsibleDatalist();
        }

        function getConfiguredResponsibleAreas() {
            const configuredAreas = (automationConfig && Array.isArray(automationConfig.areas))
                ? automationConfig.areas.map(a => String(a.area || '').trim()).filter(Boolean)
                : [];
            const unique = [];
            configuredAreas.forEach(area => {
                if (!unique.some(existing => normalizeKey(existing) === normalizeKey(area))) unique.push(area);
            });
            return unique;
        }

        // Alimenta os campos de Área / Responsável com os nomes cadastrados em Configurações.
        // Valores antigos que não existam mais no cadastro permanecem selecionáveis no registro que já os utiliza.
        function refreshResponsibleDatalist() {
            const configuredAreas = getConfiguredResponsibleAreas();
            ['noteResponsibleField', 'extraNoteResponsibleField'].forEach(fieldId => {
                const field = document.getElementById(fieldId);
                if (!field) return;
                const selectedValue = String(field.value || '').trim();
                const options = ['<option value="">Selecione uma área / responsável...</option>'];
                configuredAreas.forEach(area => {
                    options.push(`<option value="${escapeHTML(area)}">${escapeHTML(area)}</option>`);
                });
                const selectedIsConfigured = configuredAreas.some(area => normalizeKey(area) === normalizeKey(selectedValue));
                if (selectedValue && !selectedIsConfigured) {
                    options.push(`<option value="${escapeHTML(selectedValue)}">Registro anterior: ${escapeHTML(selectedValue)}</option>`);
                }
                field.innerHTML = options.join('');
                if (selectedValue) {
                    const canonical = configuredAreas.find(area => normalizeKey(area) === normalizeKey(selectedValue));
                    field.value = canonical || selectedValue;
                } else {
                    field.value = '';
                }
            });
        }

        // Seleciona o nome cadastrado. Valores históricos fora do cadastro são preservados sem permitir texto livre.
        function setResponsibleSelectValue(fieldId, desiredValue) {
            const field = document.getElementById(fieldId);
            if (!field) return;
            const desired = String(desiredValue || '').trim();
            if (!desired) { field.value = ''; return; }
            const options = Array.from(field.options || []);
            const matching = options.find(option => option.value && normalizeKey(option.value) === normalizeKey(desired));
            if (matching) {
                field.value = matching.value;
                return;
            }
            const legacyOption = document.createElement('option');
            legacyOption.value = desired;
            legacyOption.textContent = `Registro anterior: ${desired}`;
            legacyOption.dataset.legacy = 'true';
            field.appendChild(legacyOption);
            field.value = desired;
        }

        function openQuickAddModal() {
            if (activeBoard === 'daily') openDailyNoteModal('CIVIL');
            else if (activeBoard === 'production') openExtraNoteModal('production');
            else if (activeBoard === 'communications') openExtraNoteModal('communications');
            else openNoteModal('FR 01');
        }

        function updateModalDeadlinePreview() {
            const banner = document.getElementById('deadlineStatusBanner');
            if (!banner) return;

            const id = document.getElementById('noteIdField')?.value || '';
            const existing = id ? notes.find(n => n.id === id) : null;
            const dateVal = document.getElementById('noteDateField')?.value || getTodayISO();
            const inDaily = document.getElementById('noteInDailyField')?.checked || false;
            const markedCompleted = document.getElementById('noteCompletedField')?.checked || false;

            if (existing && (existing.completed || existing.archived)) {
                const completedDate = existing.completedAt ? formatDateBR(existing.completedAt) : 'não informada';
                banner.className = 'info-box info-box-green';
                banner.innerHTML = `🔒 <strong>Registro concluído/arquivado:</strong> status histórico preservado. Data de conclusão: <strong>${completedDate}</strong>.`;
                banner.style.display = 'block';
                return;
            }

            if (markedCompleted) {
                banner.className = 'info-box info-box-green';
                banner.innerHTML = `✅ <strong>Ação marcada como Concluída:</strong> ao salvar, será arquivada automaticamente no Histórico.`;
                banner.style.display = 'block';
                return;
            }

            if (inDaily) {
                banner.className = 'info-box info-box-blue';
                banner.innerHTML = `📋 <strong>Atividade no Plano do Dia:</strong> a contagem do prazo do Quadro Principal fica suspensa enquanto permanecer neste painel.`;
                banner.style.display = 'block';
                return;
            }

            const deadlineInput = document.getElementById('noteDeadlineDaysField')?.value;
            const deadlineOverride = normalizeIndividualDeadlineDays(deadlineInput);
            const dl = getDeadlineInfo({ date: dateVal, deadlineDays: deadlineOverride, completed: false, archived: false });
            if (dl.isOverdue) {
                banner.className = 'info-box info-box-red';
                banner.innerHTML = `⚠️ <strong>PRAZO VENCIDO:</strong> Esta ação tem <strong>${dl.daysElapsed} dia(s)</strong> (prazo aplicado: ${dl.limit} dias).`;
            } else {
                banner.className = 'info-box info-box-yellow';
                banner.innerHTML = `⏱️ <strong>Prazo:</strong> ${dl.daysElapsed} dia(s) decorrido(s) • Restam <strong>${Math.max(0, dl.daysRemaining)} dia(s)</strong> (prazo aplicado: ${dl.limit} dias).`;
            }
            banner.style.display = 'block';
        }

        function openNoteModal(furnaceCode) {
            resetDateProtectionState();
            configureProtectedDateField('noteDateField', 'noteDateUnlockBtn', '');
            configureProtectedDateField('dailyPlannedDateField', 'dailyPlannedDateUnlockBtn', '');
            noteModalSource = 'main';
            document.getElementById('noteModalTitle').textContent = `Novo Post-it — ${furnaceCode || 'Quadro Principal'}`;
            document.getElementById('noteIdField').value = '';
            setNoteFurnaceField(furnaceCode || 'FR 01');
            document.getElementById('noteDateField').value = getTodayISO();
            configureProtectedDeadlineField('noteDeadlineDaysField', 'noteDeadlineUnlockBtn', '', false);
            refreshResponsibleDatalist();
            setResponsibleSelectValue('noteResponsibleField', '');
            document.getElementById('noteTextField').value = '';
            document.getElementById('noteFollowUpField').value = '';
            document.getElementById('dailyPlannedDateField').value = getTodayISO();
            document.getElementById('dailyShiftField').value = normalizeTurma(governanceSettings.defaultShift, 'TURMA A');
            configureMainTransfer(null, false);
            configureDailyTransfer(null, false);
            document.getElementById('noteActivityRecordPanel').style.display = 'none';
            document.getElementById('noteInDailyField').checked = false;
            document.getElementById('noteInDailyField').disabled = false;
            document.getElementById('noteDailySectorField').value = 'OPERAÇÃO';
            document.getElementById('noteDailySectorField').disabled = false;
            document.getElementById('noteCompletedField').checked = false;
            document.getElementById('noteCompletedField').disabled = true;

            document.getElementById('completeActionBox').style.display = 'none';
            document.getElementById('btnDeleteNote').style.display = 'none';

            toggleDailySectorField();
            updateModalDeadlinePreview();
            document.getElementById('noteModal').classList.add('open');
            setTimeout(() => document.getElementById('noteTextField').focus(), 60);
        }

        function openDailyNoteModal(sector) {
            resetDateProtectionState();
            configureProtectedDateField('noteDateField', 'noteDateUnlockBtn', '');
            configureProtectedDateField('dailyPlannedDateField', 'dailyPlannedDateUnlockBtn', '');
            noteModalSource = 'daily';
            document.getElementById('noteModalTitle').textContent = `Novo Post-it — Plano do Dia (${sector})`;
            document.getElementById('noteIdField').value = '';
            setNoteFurnaceField('');
            document.getElementById('noteDateField').value = getTodayISO();
            configureProtectedDeadlineField('noteDeadlineDaysField', 'noteDeadlineUnlockBtn', '', false);
            refreshResponsibleDatalist();
            setResponsibleSelectValue('noteResponsibleField', '');
            document.getElementById('noteTextField').value = '';
            document.getElementById('noteFollowUpField').value = '';
            document.getElementById('dailyPlannedDateField').value = getTodayISO();
            document.getElementById('dailyShiftField').value = normalizeTurma(governanceSettings.defaultShift, 'TURMA A');
            configureMainTransfer(null, false);
            configureDailyTransfer(null, false);
            document.getElementById('noteActivityRecordPanel').style.display = 'none';
            document.getElementById('noteInDailyField').checked = true;
            document.getElementById('noteInDailyField').disabled = true;
            const dailyToggleRow = document.getElementById('noteInDailyToggleRow');
            if (dailyToggleRow) dailyToggleRow.style.display = 'none';
            document.getElementById('noteDailySectorField').value = DAILY_SECTORS.includes(sector) ? sector : 'OPERAÇÃO';
            document.getElementById('noteDailySectorField').disabled = false;
            document.getElementById('noteCompletedField').checked = false;
            document.getElementById('noteCompletedField').disabled = true;

            document.getElementById('btnDeleteNote').style.display = 'none';

            toggleDailySectorField();
            updateModalDeadlinePreview();
            document.getElementById('noteModal').classList.add('open');
            setTimeout(() => document.getElementById('noteTextField').focus(), 60);
        }

        function openEditNoteModal(noteId, sourceBoard = 'other') {
            noteModalSource = sourceBoard === 'main' ? 'main' : (sourceBoard === 'daily' ? 'daily' : 'other');
            const note = notes.find(n => n.id === noteId);
            if (!note) return;

            if (note.completed || note.archived) {
                document.getElementById('noteModalTitle').textContent = `Post-it Concluído / Arquivado — ${note.furnace || note.dailySector || 'Histórico'}`;
            } else if (note.inDailyPlan) {
                document.getElementById('noteModalTitle').textContent = `Editar Post-it — Plano do Dia (${note.dailySector || 'Geral'})`;
            } else {
                document.getElementById('noteModalTitle').textContent = `Editar Post-it — ${note.furnace || 'Quadro Principal'}`;
            }

            __editingNoteVersion = note.version || 1;
            document.getElementById('noteIdField').value = note.id;
            setNoteFurnaceField(note.furnace || '');
            resetDateProtectionState();
            document.getElementById('noteDateField').value = note.date || getTodayISO();
            configureProtectedDateField('noteDateField', 'noteDateUnlockBtn', note.date || '');
            configureProtectedDeadlineField('noteDeadlineDaysField', 'noteDeadlineUnlockBtn', getDeadlineLimit(note), true);
            refreshResponsibleDatalist();
            setResponsibleSelectValue('noteResponsibleField', note.responsible || '');
            document.getElementById('noteTextField').value = note.text || '';
            document.getElementById('noteFollowUpField').value = note.followUp || '';
            document.getElementById('dailyPlannedDateField').value = note.plannedFor || note.date || getTodayISO();
            configureProtectedDateField('dailyPlannedDateField', 'dailyPlannedDateUnlockBtn', note.plannedFor || '');
            document.getElementById('dailyShiftField').value = normalizeTurma(note.shift, normalizeTurma(governanceSettings.defaultShift, 'TURMA A'));
            configureMainTransfer(note, Boolean(note.id && !note.inDailyPlan && !note.completed && !note.archived && noteModalSource === 'main'));
            configureDailyTransfer(note, Boolean(note.id && note.inDailyPlan && !note.completed && !note.archived && noteModalSource === 'daily'));
            renderNoteActivityRecord(note);
            document.getElementById('noteInDailyField').checked = Boolean(note.inDailyPlan);
            document.getElementById('noteDailySectorField').value = DAILY_SECTORS.includes(note.dailySector) ? note.dailySector : 'OPERAÇÃO';
            document.getElementById('noteCompletedField').checked = Boolean(note.completed || note.archived);
            document.getElementById('noteInDailyField').disabled = Boolean(note.inDailyPlan || noteModalSource === 'daily');
            document.getElementById('noteDailySectorField').disabled = Boolean(note.completed || note.archived);
            document.getElementById('noteCompletedField').disabled = false;

            toggleDailySectorField();
            updateModalDeadlinePreview();
            document.getElementById('noteModal').classList.add('open');
        }

        function closeNoteModal() {
            document.getElementById('noteModal').classList.remove('open');
            resetDateProtectionState();
        }

        function toggleDailySectorField() {
            const inDailyField = document.getElementById('noteInDailyField');
            const sectorField = document.getElementById('noteDailySectorField');
            const id = document.getElementById('noteIdField').value;
            const existing = id ? notes.find(n => n.id === id) : null;
            const isFinalized = Boolean(existing && (existing.completed || existing.archived));
            const mustRemainDaily = Boolean((existing && existing.inDailyPlan) || (!existing && noteModalSource === 'daily'));
            const toggleRow = document.getElementById('noteInDailyToggleRow');

            // Uma vez no Plano do Dia, a atividade não retorna a outro painel.
            // A única saída operacional é a conclusão e o arquivamento.
            if (mustRemainDaily || isFinalized && existing?.inDailyPlan) {
                inDailyField.checked = true;
                inDailyField.disabled = true;
                if (toggleRow) toggleRow.style.display = 'none';
            } else {
                inDailyField.disabled = false;
                if (toggleRow) toggleRow.style.display = 'block';
            }

            if (isFinalized) {
                inDailyField.checked = Boolean(existing.inDailyPlan);
                inDailyField.disabled = true;
                sectorField.value = DAILY_SECTORS.includes(existing.dailySector) ? existing.dailySector : 'OPERAÇÃO';
                sectorField.disabled = true;
                document.getElementById('noteCompletedField').checked = Boolean(existing.completed || existing.archived);
            } else {
                sectorField.disabled = false;
            }

            const checked = Boolean(inDailyField.checked);
            // Ao mover pela primeira vez do Quadro Principal para o Plano do Dia,
            // a data planejada passa a ser hoje, não a data antiga de abertura.
            if (checked && existing && !existing.inDailyPlan && !existing.plannedFor && !isFinalized) {
                const plannedDate = document.getElementById('dailyPlannedDateField');
                if (plannedDate) plannedDate.value = getTodayISO();
            }
            document.getElementById('dailySectorWrap').style.display = checked ? 'block' : 'none';
            const mainTransferPanel = document.getElementById('mainTransferPanel');
            if (mainTransferPanel) mainTransferPanel.style.display = (!checked && noteModalSource === 'main' && id && existing && !isFinalized) ? 'flex' : 'none';

            const canMarkComplete = Boolean(!isFinalized && checked && id && existing && existing.inDailyPlan && noteModalSource === 'daily');
            document.getElementById('completeActionBox').style.display = canMarkComplete ? 'block' : 'none';
            document.getElementById('noteCompletedField').disabled = !canMarkComplete;
            if (!canMarkComplete && !isFinalized) document.getElementById('noteCompletedField').checked = false;

            const canDelete = Boolean(noteModalSource === 'main' && id && existing && !isFinalized && !existing.inDailyPlan && !checked);
            document.getElementById('btnDeleteNote').style.display = canDelete ? 'inline-flex' : 'none';
            updateModalDeadlinePreview();
        }

        function saveNoteForm(event) {
            event.preventDefault();
            const id = document.getElementById('noteIdField').value;
            const furnaceSelected = document.getElementById('noteFurnaceField').value;
            let furnace = furnaceSelected;
            if (furnaceSelected === CUSTOM_LOCATION_VALUE) {
                furnace = normalizeCustomLocation(document.getElementById('noteCustomLocationField').value);
                if (!furnace) { showToast('Digite o local do post-it (ex.: Pátio, Galpão 3).'); return; }
            }
            const rawDate = document.getElementById('noteDateField').value || getTodayISO();
            const existingNote = id ? notes.find(n => n.id === id) : null;
            if (existingNote && __editingNoteVersion != null && (existingNote.version || 1) !== __editingNoteVersion) {
                if (!confirm('⚠️ Este post-it foi alterado por outra pessoa depois que você abriu a edição (versão ' + (existingNote.version || 1) + '). Salvar agora vai sobrescrever a versão mais recente. Deseja continuar mesmo assim?')) return;
            }
            if (existingNote && !validateProtectedDateChange('noteDateField', existingNote.date, rawDate, 'Data da anotação')) return;
            const date = existingNote && !authorizedDateFields.has('noteDateField') ? existingNote.date : rawDate;
            const responsible = document.getElementById('noteResponsibleField').value.trim();
            const text = document.getElementById('noteTextField').value.trim();
            const followUp = document.getElementById('noteFollowUpField').value.trim();
            const currentOperator = governanceSettings.currentOperator || '';
            const rawPlannedForInput = document.getElementById('dailyPlannedDateField').value || date;
            if (existingNote?.plannedFor && !validateProtectedDateChange('dailyPlannedDateField', existingNote.plannedFor, rawPlannedForInput, 'Data prevista do Plano do Dia')) return;
            const plannedForInput = existingNote?.plannedFor && !authorizedDateFields.has('dailyPlannedDateField') ? existingNote.plannedFor : rawPlannedForInput;
            const plannedFor = parseISODateToUTC(plannedForInput) !== null ? plannedForInput : date;
            const selectedShift = document.getElementById('dailyShiftField').value;
            const deadlineDaysRaw = document.getElementById('noteDeadlineDaysField').value.trim();
            const requestedDeadlineDays = deadlineDaysRaw ? normalizeIndividualDeadlineDays(deadlineDaysRaw) : getDeadlineDays();
            if (deadlineDaysRaw && requestedDeadlineDays === null) { showToast('O prazo individual deve ser um número inteiro entre 1 e 365 dias.'); return; }
            const previousDeadlineDays = existingNote ? getDeadlineLimit(existingNote) : null;
            if (existingNote && !validateProtectedDeadlineChange('noteDeadlineDaysField', previousDeadlineDays, requestedDeadlineDays, 'Prazo de vencimento')) return;
            const individualDeadlineDays = existingNote && !authorizedDeadlineFields.has('noteDeadlineDaysField')
                ? previousDeadlineDays : requestedDeadlineDays;
            const alreadyCompleted = Boolean(existingNote && (existingNote.completed || existingNote.archived));
            // Registros concluídos/arquivados mantêm sua posição histórica e disciplina.
            const inDailyPlan = alreadyCompleted
                ? Boolean(existingNote.inDailyPlan)
                : (existingNote?.inDailyPlan ? true : (noteModalSource === 'daily' ? true : document.getElementById('noteInDailyField').checked));
            const dailySector = alreadyCompleted
                ? (existingNote.dailySector || '')
                : (inDailyPlan ? document.getElementById('noteDailySectorField').value : '');
            const mayCompleteHere = Boolean(id && existingNote && existingNote.inDailyPlan && inDailyPlan && noteModalSource === 'daily');
            // Só uma atividade já existente no Plano do Dia pode receber conclusão pela edição.
            // Uma atividade recém-criada ou apenas movida para o Plano precisa ser concluída depois.
            const completed = alreadyCompleted || (mayCompleteHere && document.getElementById('noteCompletedField').checked);

            if (!text) {
                showToast('Preencha a descrição do post-it.');
                return;
            }
            if (!inDailyPlan && !furnace) {
                showToast('Selecione um forno para manter o post-it no Quadro Principal.');
                return;
            }

            if (id) {
                const updated = notes.map(n => {
                    if (n.id !== id) return n;
                    const dateChanged = n.date !== date;
                    const responsibleChanged = normalizeKey(n.responsible) !== normalizeKey(responsible);
                    const deadlineChanged = Number(n.deadlineDays || getDeadlineDays()) !== Number(individualDeadlineDays || getDeadlineDays());
                    return {
                        ...n,
                        furnace,
                        date,
                        responsible,
                        text,
                        inDailyPlan,
                        dailySector,
                        plannedFor: alreadyCompleted ? (n.plannedFor || n.date) : (inDailyPlan ? plannedFor : (n.plannedFor || '')),
                        shift: selectedShift,
                        deadlineDays: individualDeadlineDays,
                        followUp,
                        updatedAtISO: new Date().toISOString(),
                        updatedBy: currentOperator,
                        completed: alreadyCompleted ? Boolean(n.completed) : completed,
                        archived: alreadyCompleted ? Boolean(n.archived || n.completed) : completed,
                        completedAt: alreadyCompleted ? (n.completedAt || '') : (completed ? getTodayISO() : ''),
                        completedBy: alreadyCompleted ? (n.completedBy || '') : (completed ? currentOperator : ''),
                        inDailyPlan: alreadyCompleted ? Boolean(n.inDailyPlan) : inDailyPlan,
                        dailySector: alreadyCompleted ? (n.dailySector || '') : dailySector,
                        notifiedOverdue: (dateChanged || responsibleChanged || deadlineChanged) ? false : n.notifiedOverdue
                    };
                });
                saveNotes(updated);
                recordAuthorizedDateChanges([
                    { fieldId: 'noteDateField', label: 'Data da anotação', oldValue: existingNote?.date, newValue: date },
                    { fieldId: 'dailyPlannedDateField', label: 'Data prevista do Plano do Dia', oldValue: existingNote?.plannedFor, newValue: inDailyPlan ? plannedFor : '' }
                ], id, existingNote?.inDailyPlan || inDailyPlan ? 'Plano do Dia' : 'Quadro Principal');
                recordAuthorizedDeadlineChanges([
                    { fieldId: 'noteDeadlineDaysField', oldValue: previousDeadlineDays, newValue: individualDeadlineDays }
                ], id, existingNote?.inDailyPlan || inDailyPlan ? 'Plano do Dia' : 'Quadro Principal');
                if (completed) showToast('✅ Ação concluída e arquivada automaticamente no Histórico!');
                else if (inDailyPlan) showToast(`📋 Post-it movido para o Plano do Dia (${dailySector})!`);
                else showToast(`✅ Post-it atualizado em ${furnace}!`);
            } else {
                const newNote = {
                    id: generateId(),
                    furnace,
                    date,
                    responsible,
                    text,
                    inDailyPlan,
                    dailySector,
                    completed,
                    archived: completed ? true : false,
                    completedAt: completed ? getTodayISO() : '',
                    completedBy: completed ? currentOperator : '',
                    notifiedOverdue: false,
                    plannedFor: inDailyPlan ? plannedFor : '',
                    shift: selectedShift,
                    deadlineDays: individualDeadlineDays,
                    followUp,
                    createdAtISO: new Date().toISOString(),
                    updatedAtISO: new Date().toISOString(),
                    createdBy: currentOperator,
                    updatedBy: currentOperator
                };
                saveNotes([...notes, newNote]);
                if (completed) showToast('✅ Ação salva como concluída e arquivada no Histórico!');
                else if (inDailyPlan) showToast(`📋 Novo post-it adicionado ao Plano do Dia (${dailySector})!`);
                else showToast(`✅ Novo post-it adicionado em ${furnace}!`);
            }

            closeNoteModal();
            if (document.getElementById('tableModal').classList.contains('open')) renderHistoryTable();
        }

        /* ----------------------------------------------------------------------
           9. SENHA DE AUTORIZAÇÃO — EXCLUIR POST-IT E RESTAURAR PADRÃO — EXCLUIR POST-IT E RESTAURAR PADRÃO
           ---------------------------------------------------------------------- */
        function openPasswordModal({ title, warningHtml, confirmLabel, onConfirm }) {
            pendingPasswordAction = onConfirm;
            document.getElementById('pwdModalTitle').textContent = title;
            document.getElementById('pwdModalWarning').innerHTML = warningHtml;
            document.getElementById('pwdConfirmBtn').textContent = confirmLabel || 'Confirmar';
            document.getElementById('pwdInputField').value = '';
            document.getElementById('pwdErrorMsg').style.display = 'none';
            document.getElementById('passwordConfirmModal').classList.add('open');
            setTimeout(() => document.getElementById('pwdInputField').focus(), 60);
        }

        function closePasswordConfirmModal() {
            document.getElementById('passwordConfirmModal').classList.remove('open');
            pendingPasswordAction = null;
        }

        async function submitPasswordConfirm() {
            const val = (document.getElementById('pwdInputField').value || '').trim();
            const errEl = document.getElementById('pwdErrorMsg');
            if (val.length < 4) {
                errEl.textContent = 'Defina uma senha com ao menos 4 caracteres. Ela será a senha da equipe.';
                errEl.style.display = 'block';
                document.getElementById('pwdInputField').focus();
                return;
            }
            try {
                const res = await window.FB.verifyOrDefine(val);
                if (!res.ok) {
                    errEl.textContent = res.error || 'Senha incorreta.';
                    errEl.style.display = 'block';
                    document.getElementById('pwdInputField').focus();
                    document.getElementById('pwdInputField').select();
                    return;
                }
                if (res.defined) showToast('Senha da equipe definida e guardada no Firebase só como hash.');
                const cb = pendingPasswordAction;
                closePasswordConfirmModal();
                if (typeof cb === 'function') cb();
            } catch (e) {
                errEl.textContent = 'Não foi possível verificar a senha: ' + (e.message || 'erro de rede');
                errEl.style.display = 'block';
            }
        }

        async function changeAuthPassword() {
            const currentEl = document.getElementById('cfgAuthCurrentPassword');
            const newEl = document.getElementById('cfgAuthNewPassword');
            const statusEl = document.getElementById('cfgAuthPasswordStatus');
            const current = (currentEl?.value || '').trim();
            const next = (newEl?.value || '').trim();
            if (next.length < 4) { if (statusEl) statusEl.textContent = 'A nova senha precisa de ao menos 4 caracteres.'; return; }
            try {
                const res = await window.FB.changePassword(current, next);
                if (!res.ok) { if (statusEl) statusEl.textContent = res.error || 'Não foi possível trocar a senha.'; return; }
                if (currentEl) currentEl.value = '';
                if (newEl) newEl.value = '';
                if (statusEl) statusEl.textContent = 'Senha da equipe alterada. A troca ficou registrada na auditoria.';
                showToast('🔒 Senha da equipe alterada.');
            } catch (e) {
                if (statusEl) statusEl.textContent = 'Não foi possível trocar a senha: ' + (e.message || 'erro de rede');
            }
        }

        function configureMainTransfer(note, isExisting) {
            const panel = document.getElementById('mainTransferPanel');
            const target = document.getElementById('mainTransferTargetField');
            if (!panel || !target) return;
            panel.style.display = isExisting && !document.getElementById('noteInDailyField')?.checked ? 'flex' : 'none';
            target.value = '';
            document.getElementById('mainTransferProductionDayField').value = 'SEGUNDA';
            document.getElementById('mainTransferProductionSectorField').value = 'OPERAÇÃO';
            updateMainTransferProductionDate();
            updateMainTransferFields();
        }

        function configureDailyTransfer(note, isExisting) {
            // Regra operacional: uma vez no Plano do Dia, não há transferência de saída.
            // O único encerramento permitido é concluir a atividade.
            return false;
        }

        function updateMainTransferFields() {
            const target = document.getElementById('mainTransferTargetField')?.value || '';
            const production = document.getElementById('mainTransferProductionFields');
            if (production) production.style.display = target === 'production' ? 'grid' : 'none';
            const button = document.getElementById('mainTransferSubmitBtn');
            if (button) button.disabled = !['production', 'communications'].includes(target);
        }



        function updateMainTransferProductionDate() {
            const day = document.getElementById('mainTransferProductionDayField')?.value || 'SEGUNDA';
            const week = document.getElementById('productionWeekFilter')?.value || '';
            const field = document.getElementById('mainTransferProductionDateField');
            if (field) field.value = getNextDateForWeekday(day, week);
        }

        function appendTransferOrigin(followUp, originLabel) {
            const tag = `[Origem: ${String(originLabel || '').trim()}]`;
            const current = String(followUp || '').trim();
            if (!originLabel || current.toLowerCase().includes(tag.toLowerCase())) return current;
            return current ? `${current}\n${tag}` : tag;
        }

        function transferMainNoteFromModal() {
            const sourceId = document.getElementById('noteIdField')?.value || '';
            const targetBoard = document.getElementById('mainTransferTargetField')?.value || '';
            if (noteModalSource !== 'main' || !sourceId) { showToast('⚠️ Abra um post-it já salvo no Quadro Principal para transferi-lo.'); return; }
            const source = notes.find(item => item.id === sourceId);
            if (!source || source.inDailyPlan || source.inProductionPlan || source.inCommunicationBoard || source.completed || source.archived) {
                showToast('⚠️ Somente post-its ativos do Quadro Principal podem ser transferidos por esta opção.'); return;
            }
            if (!['production', 'communications'].includes(targetBoard)) { showToast('Selecione Kanban de Produção ou Comunicações. Para o Plano do Dia, use a caixa azul de movimentação acima.'); return; }
            const rawDate = document.getElementById('noteDateField').value || source.date;
            if (!validateProtectedDateChange('noteDateField', source.date, rawDate, 'Data da anotação')) return;
            const date = authorizedDateFields.has('noteDateField') ? rawDate : source.date;
            const responsible = document.getElementById('noteResponsibleField').value.trim();
            const text = document.getElementById('noteTextField').value.trim();
            const baseFollowUp = document.getElementById('noteFollowUpField').value.trim();
            const followUp = appendTransferOrigin(baseFollowUp, source.furnace || 'Quadro Principal');
            const shift = normalizeTurma(document.getElementById('dailyShiftField').value, normalizeTurma(source.shift, normalizeTurma(governanceSettings.defaultShift, 'TURMA A')));
            if (!text || parseISODateToUTC(date) === null) { showToast('Preencha uma descrição e uma data válida antes de transferir.'); return; }

            const deadlineDaysRaw = document.getElementById('noteDeadlineDaysField').value.trim();
            const requestedDeadlineDays = deadlineDaysRaw ? normalizeIndividualDeadlineDays(deadlineDaysRaw) : getDeadlineDays();
            if (deadlineDaysRaw && requestedDeadlineDays === null) { showToast('O prazo individual deve ser um número inteiro entre 1 e 365 dias.'); return; }
            const oldDeadlineDays = getDeadlineLimit(source);
            if (!validateProtectedDeadlineChange('noteDeadlineDaysField', oldDeadlineDays, requestedDeadlineDays, 'Prazo de vencimento')) return;
            const deadlineDays = authorizedDeadlineFields.has('noteDeadlineDaysField') ? requestedDeadlineDays : oldDeadlineDays;
            const nextNotes = [...notes];
            const nextProduction = [...productionItems];
            const nextCommunications = [...communicationItems];
            const newId = generateId();
            const operator = governanceSettings.currentOperator || '';
            const now = new Date().toISOString();
            const idx = nextNotes.findIndex(note => note.id === sourceId);
            if (idx < 0) { showToast('A demanda original não foi encontrada.'); return; }
            nextNotes[idx] = {
                ...nextNotes[idx], date, responsible, text, shift, followUp,
                deadlineDays,
                inDailyPlan: false, dailySector: '', plannedFor: '',
                inProductionPlan: targetBoard === 'production', productionItemId: targetBoard === 'production' ? newId : '',
                inCommunicationBoard: targetBoard === 'communications', communicationItemId: targetBoard === 'communications' ? newId : '',
                updatedAtISO: now, updatedBy: operator
            };

            if (targetBoard === 'production') {
                const day = document.getElementById('mainTransferProductionDayField').value;
                const sector = document.getElementById('mainTransferProductionSectorField').value;
                const plannedDate = document.getElementById('mainTransferProductionDateField').value;
                if (!PRODUCTION_DAYS.includes(day) || !PRODUCTION_SECTORS.includes(sector) || parseISODateToUTC(plannedDate) === null) { showToast('Selecione dia, disciplina e data válidos para o Kanban de Produção.'); return; }
                nextProduction.push(normalizeExtraItem({
                    id: newId, date, openedDate: date, plannedDate, responsible, text, day, sector, shift, followUp, deadlineDays,
                    sourceNoteId: sourceId, sourceFurnace: source.furnace,
                    createdAt: getTodayISO(), updatedAt: getTodayISO(), createdAtISO: now, updatedAtISO: now,
                    createdBy: operator, updatedBy: operator, completed: false, archived: false
                }, 'production'));
            } else {
                nextCommunications.push(normalizeExtraItem({
                    id: newId, date, openedDate: date, responsible, text, shift, followUp, deadlineDays,
                    sourceNoteId: sourceId, sourceFurnace: source.furnace,
                    createdAt: getTodayISO(), updatedAt: getTodayISO(), createdAtISO: now, updatedAtISO: now,
                    createdBy: operator, updatedBy: operator
                }, 'communications'));
            }

            if (!persistCrossPanelTransfer(nextNotes, nextProduction, nextCommunications)) return;
            recordAuthorizedDateChanges([{ fieldId: 'noteDateField', label: 'Data da anotação', oldValue: source.date, newValue: date }], sourceId, 'Quadro Principal');
            recordAuthorizedDeadlineChanges([{ fieldId: 'noteDeadlineDaysField', oldValue: oldDeadlineDays, newValue: deadlineDays }], sourceId, 'Quadro Principal');
            appendAuditEvent('TRANSFERÊNCIA ENTRE PAINÉIS', targetBoard === 'production' ? 'Quadro Principal → Kanban de Produção' : 'Quadro Principal → Comunicações', newId,
                targetBoard === 'production' ? `Demanda do ${source.furnace || 'Quadro Principal'} vinculada ao Kanban. ID de origem preservado: ${sourceId}.` : `Demanda do ${source.furnace || 'Quadro Principal'} encaminhada ao Mural de Comunicações mantendo vínculo com o forno.`,
                { sourceNoteId: sourceId, sourceFurnace: source.furnace, targetBoard });
            scheduleAutomaticBackup('Transferência do Quadro Principal');
            closeNoteModal();
            switchBoard(targetBoard);
            const labels = { production: 'Kanban de Produção', communications: 'Comunicações' };
            showToast(`✅ Post-it transferido do Quadro Principal para ${labels[targetBoard]}. Vínculo com ${source.furnace || 'a demanda original'} preservado.`);
        }

        function transferDailyNoteFromModal() {
            showToast('⛔ Esta atividade já está no Plano do Dia. Ela não pode voltar nem ser encaminhada para outro painel; somente pode ser concluída.');
            return false;
        }

        function openDeletePasswordModal(specificId) {
            const targetId = specificId || document.getElementById('noteIdField').value;
            const note = notes.find(n => n.id === targetId);
            if (!note) return;
            if (noteModalSource !== 'main' || note.inDailyPlan) {
                showToast('A exclusão é permitida apenas no Quadro Principal.');
                return;
            }
            openPasswordModal({
                title: '🔒 Excluir Post-it (Confirmação Local)',
                warningHtml: `Você está prestes a <strong>excluir permanentemente</strong> o post-it de <strong>${escapeHTML(note.furnace || 'Quadro Principal')}</strong>:<br><em>"${escapeHTML(note.text)}"</em>`,
                confirmLabel: '🗑️ Excluir Post-it',
                onConfirm: () => {
                    saveNotes(notes.filter(n => n.id !== targetId));
                    closeNoteModal();
                    if (document.getElementById('tableModal').classList.contains('open')) renderHistoryTable();
                    showToast('🗑️ Post-it excluído com sucesso!');
                }
            });
        }

        function openRestoreConfirmModal() {
            openPasswordModal({
                title: '⚠️ Limpar Quadro — ATENÇÃO',
                warningHtml: `<strong>ATENÇÃO:</strong> Esta ação vai <strong>APAGAR OS DADOS, HISTÓRICO E POST-ITS</strong> do Quadro Principal e do Plano do Dia.<br><br><strong>O Kanban de Produção, o Mural de Comunicações e TODAS as interdições ativas de Acesso Proibido serão mantidos.</strong> A restauração padrão não libera nenhum forno. Para remover uma interdição, use individualmente a placa do forno e conclua o procedimento da tela de Segurança.<br><br><span style="font-size:11.5px;">As configurações de prazo, e-mails, identificação e turmas também serão mantidas. O código local serve apenas como barreira contra cliques acidentais, não como controle de acesso.</span><br><br>Digite o código local de confirmação para evitar exclusões acidentais (não é autenticação de usuário):`,
                confirmLabel: '⚠️ Apagar Tudo e Restaurar',
                onConfirm: () => {
                    const preservedRestrictions = restrictedFurnaces.length;
                    // Não tocar em restrictedFurnaceStates: o reset operacional não é liberação de segurança.
                    saveNotes(getDefaultNotes(), true);
                    appendAuditEvent('RESTAURAÇÃO PADRÃO DO QUADRO', 'Sistema', '',
                        `Quadro Principal e Plano do Dia restaurados. ${preservedRestrictions} interdição(ões) ativa(s) preservada(s).`);
                    scheduleAutomaticBackup('Restauração padrão com interdições preservadas');
                    showToast(`↺ Quadro operacional restaurado. ${preservedRestrictions} interdição(ões) de segurança mantida(s).`);
                }
            });
        }

        /* ----------------------------------------------------------------------
           10. HISTÓRICO / LISTA GERAL (FILTRO POR MÊS/ANO E FORNO)
           ---------------------------------------------------------------------- */
        function openTableModal(presetFurnace) {
            if (presetFurnace) {
                document.getElementById('histMonthFilter').value = '';
                document.getElementById('histFurnaceFilter').value = presetFurnace;
                document.getElementById('histStatusFilter').value = 'all';
                document.getElementById('histSearchFilter').value = '';
            }
            renderHistoryTable();
            document.getElementById('tableModal').classList.add('open');
        }

        function closeTableModal() {
            document.getElementById('tableModal').classList.remove('open');
        }

        function setHistoryLastMonth() {
            const now = new Date();
            now.setMonth(now.getMonth() - 1);
            document.getElementById('histMonthFilter').value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            renderHistoryTable();
        }

        function resetHistoryFilters() {
            document.getElementById('histMonthFilter').value = '';
            document.getElementById('histFurnaceFilter').value = 'all';
            document.getElementById('histStatusFilter').value = 'all';
            document.getElementById('histSearchFilter').value = '';
            renderHistoryTable();
        }

        function getFilteredHistoryNotes() {
            const monthVal = document.getElementById('histMonthFilter')?.value || '';
            const furnaceVal = document.getElementById('histFurnaceFilter')?.value || 'all';
            const statusVal = document.getElementById('histStatusFilter')?.value || 'all';
            const q = (document.getElementById('histSearchFilter')?.value || '').trim().toLowerCase();
            const standaloneKanban = productionItems.filter(item => !item.sourceNoteId).map(item => ({
                id: `kanban_history_${item.id}`, historyProductionItemId: item.id, productionItemId: item.id,
                furnace: item.sourceFurnace || '', date: item.openedDate || item.date, responsible: item.responsible || '',
                text: item.text || '', dailySector: '', shift: item.shift || '', followUp: item.followUp || '', deadlineDays: item.deadlineDays,
                inDailyPlan: false, inProductionPlan: true, inCommunicationBoard: false,
                completed: Boolean(item.completed || item.archived), archived: Boolean(item.completed || item.archived),
                completedAt: item.completedAt || '', completedBy: item.completedBy || ''
            }));
            const allRecords = [...notes, ...standaloneKanban];
            return allRecords.filter(n => {
                if (monthVal && !(n.date || '').startsWith(monthVal)) return false;
                if (furnaceVal !== 'all' && n.furnace !== furnaceVal) return false;
                if (statusVal === 'main' && (n.archived || n.completed || n.inDailyPlan || n.inProductionPlan || n.inCommunicationBoard)) return false;
                if (statusVal === 'daily' && (n.archived || n.completed || !n.inDailyPlan || n.inProductionPlan || n.inCommunicationBoard)) return false;
                if (statusVal === 'overdue' && (n.archived || n.completed || n.inDailyPlan && !n.inProductionPlan && !n.inCommunicationBoard || !getDeadlineInfo(n).isOverdue)) return false;
                if (statusVal === 'archived' && !(n.archived || n.completed)) return false;
                if (q) {
                    const hay = `${n.furnace} ${n.text} ${n.responsible} ${n.dailySector} ${getTurmaDisplayLabel(n.shift)} ${formatDateBR(n.date)}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                }
                return true;
            }).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        }

        function renderHistoryTable() {
            const tbody = document.getElementById('historyTableBody');
            const countLabel = document.getElementById('histCountLabel');
            if (!tbody) return;

            const list = getFilteredHistoryNotes();
            if (countLabel) countLabel.textContent = `${list.length} registro(s) encontrado(s)`;

            if (!list.length) {
                tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:24px; color:#64748b;">Nenhum post-it encontrado para os filtros selecionados.</td></tr>`;
                return;
            }

            tbody.innerHTML = list.map(n => {
                const dl = getDeadlineInfo(n);
                let statusBadge = '';
                if (n.completed || n.archived) statusBadge = `<span class="status-pill done">✓ Concluído</span>`;
                else if (n.inProductionPlan) statusBadge = `<span class="status-pill daily">📅 Programado no Kanban${dl.isOverdue ? ` — VENCIDO (${dl.daysElapsed}d)` : ''}</span>`;
                else if (n.inCommunicationBoard) statusBadge = `<span class="status-pill daily">📣 Em Comunicações${dl.isOverdue ? ` — VENCIDO (${dl.daysElapsed}d)` : ''}</span>`;
                else if (n.inDailyPlan) statusBadge = `<span class="status-pill daily">📋 Plano do Dia</span>`;
                else if (dl.isOverdue) statusBadge = `<span class="status-pill overdue">⚠️ Vencido (${dl.daysElapsed}d)</span>`;
                else statusBadge = `<span class="status-pill active">🔥 No Forno</span>`;

                // O Histórico é somente uma porta de edição: não concede permissões
                // para concluir (Plano do Dia) nem excluir (Quadro Principal).
                return `
                    <tr>
                        <td style="white-space:nowrap; font-weight:700;">${formatDateBR(n.date)}</td>
                        <td style="white-space:nowrap; font-weight:800;">${escapeHTML(n.furnace || '—')}</td>
                        <td>${statusBadge}</td>
                        <td>${escapeHTML(n.dailySector || '—')}</td>
                        <td>${escapeHTML(n.responsible || '—')}</td>
                        <td style="min-width:220px;">${escapeHTML(n.text)}</td>
                        <td style="white-space:nowrap;">
                            <div style="display:flex; gap:4px;">
                                <button type="button" class="btn btn-outline" style="padding:3px 7px; font-size:11px;" onclick="${n.inProductionPlan && n.productionItemId ? `openExtraNoteModal('production', ${escapeJSAttribute(n.productionItemId)})` : (n.inCommunicationBoard && n.communicationItemId ? `openExtraNoteModal('communications', ${escapeJSAttribute(n.communicationItemId)})` : `openEditNoteModal(${escapeJSAttribute(n.id)})`)}">${n.inProductionPlan ? 'Abrir Kanban' : (n.inCommunicationBoard ? 'Abrir Comunicação' : 'Editar')}</button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }



        function xmlEscape(value) {
            // XML 1.0 não aceita a maioria dos caracteres de controle (ex.: NUL, BEL, VT).
            const clean = String(value === null || value === undefined ? '' : value)
                .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
            return clean
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
        }

        // Fallback multiabas compatível com Excel, totalmente offline (SpreadsheetML 2003).
        // A extensão .xls faz o Windows/Excel reconhecer a associação de planilhas.
        function downloadExcelXmlWorkbook(filename, sheets) {
            const xmlSheets = (sheets || []).map(sheet => {
                const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
                const headers = rows.length ? Object.keys(rows[0]) : ['Aviso'];
                const matrix = [headers, ...rows.map(row => headers.map(key => row[key] ?? ''))];
                const rowXml = matrix.map((row, rowIndex) => {
                    const cells = row.map(value => {
                        const numeric = typeof value === 'number' && Number.isFinite(value);
                        return `<Cell><Data ss:Type="${numeric ? 'Number' : 'String'}">${xmlEscape(value)}</Data></Cell>`;
                    }).join('');
                    const styleAttr = rowIndex === 0 ? ' ss:StyleID="Header"' : '';
                    return `<Row${styleAttr}>${cells}</Row>`;
                }).join('');
                const safeName = String(sheet.name || 'Planilha').replace(/[\[\]:*?/\\]/g, '_').slice(0, 31) || 'Planilha';
                return `<Worksheet ss:Name="${xmlEscape(safeName)}"><Table>${rowXml}</Table></Worksheet>`;
            }).join('');
            const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>` +
                `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:html="http://www.w3.org/TR/REC-html40">` +
                `<Styles><Style ss:ID="Header"><Font ss:Bold="1"/><Interior ss:Color="#DCE6F1" ss:Pattern="Solid"/><Alignment ss:Vertical="Center"/></Style></Styles>${xmlSheets}</Workbook>`;
            const blob = new Blob(['\uFEFF', xml], { type: 'application/vnd.ms-excel;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = filename.replace(/\.(xlsx|csv|xml|xls)$/i, '.xls');
            document.body.appendChild(anchor);
            anchor.click();
            document.body.removeChild(anchor);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }

        function getNoteExportStatus(note) {
            if (note.completed || note.archived) return 'Concluído / Arquivado';
            if (note.inProductionPlan) return getDeadlineInfo(note).isOverdue ? 'Programado no Kanban — VENCIDO' : 'Programado no Kanban';
            if (note.inCommunicationBoard) return getDeadlineInfo(note).isOverdue ? 'Em Comunicações — VENCIDO' : 'Em Comunicações';
            if (note.inDailyPlan) return 'Em Execução (Plano do Dia)';
            const deadline = getDeadlineInfo(note);
            if (deadline.isOverdue) return `VENCIDO (+${deadline.limit}d)`;
            return 'Ativo no Forno';
        }

        /* ----------------------------------------------------------------------
           11. PAINEL DE INDICADORES GERENCIAIS (DASHBOARD AUTOMÁTICO)
           ---------------------------------------------------------------------- */
        function normalizeDischargeSchedule(raw) {
            const clean = { version: 1, updatedAt: String(raw?.updatedAt || ''), months: {} };
            const monthMap = raw && typeof raw === 'object' && raw.months && typeof raw.months === 'object' ? raw.months : {};
            Object.entries(monthMap).forEach(([monthKey, monthData]) => {
                if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey) || !monthData || typeof monthData !== 'object') return;
                const plannedByDate = {};
                const rawDays = monthData.plannedByDate && typeof monthData.plannedByDate === 'object' ? monthData.plannedByDate : {};
                Object.entries(rawDays).forEach(([date, codes]) => {
                    if (!new RegExp('^' + monthKey + '-(0[1-9]|[12]\\d|3[01])$').test(date) || !Array.isArray(codes)) return;
                    const unique = [...new Set(codes.map(code => String(code || '').trim().toUpperCase()).filter(code => /^FR\s?0?([1-9]|[12]\d|3[0-8])$/.test(code)).map(code => {
                        const n = Number(code.replace(/\D/g, ''));
                        return `FR ${String(n).padStart(2, '0')}`;
                    }))].sort((a,b) => Number(a.slice(3)) - Number(b.slice(3)));
                    if (unique.length) plannedByDate[date] = unique;
                });
                clean.months[monthKey] = {
                    month: monthKey,
                    sourceName: String(monthData.sourceName || 'Cronograma importado').slice(0,180),
                    importedAt: String(monthData.importedAt || raw.updatedAt || ''),
                    plannedByDate,
                    plannedMarkers: Object.values(plannedByDate).reduce((sum, list) => sum + list.length, 0),
                    furnacesCovered: Number(monthData.furnacesCovered) || 38
                };
            });
            return clean;
        }

        function readEmbeddedDischargeSchedule() {
            // O cronograma não vive mais embutido no HTML: vem do Firebase
            // (panel/discharge), semeado a partir de discharge-seed.json.
            return null;
        }

        function loadDischargeSchedule() {
            const cloud = window.__cloud || {};
            dischargeSchedule = normalizeDischargeSchedule(cloud.discharge || { version: 1, updatedAt: '', months: {} });
            if (!dischargeScheduleSelectedDate) dischargeScheduleSelectedDate = getTodayISO();
        }

        function mergeDischargeSchedules(current, incoming) {
            const left = normalizeDischargeSchedule(current || {});
            const right = normalizeDischargeSchedule(incoming || {});
            const merged = { version: 1, updatedAt: [left.updatedAt, right.updatedAt].sort().pop() || '', months: { ...left.months } };
            Object.entries(right.months).forEach(([key, next]) => {
                const prior = merged.months[key];
                const priorTime = Date.parse(prior?.importedAt || '') || 0;
                const nextTime = Date.parse(next.importedAt || '') || 0;
                if (!prior || nextTime >= priorTime) merged.months[key] = next;
            });
            return merged;
        }

        function getScheduledFurnacesForDate(dateISO) {
            const monthKey = String(dateISO || '').slice(0, 7);
            return dischargeSchedule?.months?.[monthKey]?.plannedByDate?.[dateISO] || [];
        }

        function formatScheduleMonth(monthKey) {
            const [year, month] = String(monthKey || '').split('-').map(Number);
            const names = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
            return month && names[month - 1] ? `${names[month - 1]} / ${year}` : monthKey;
        }

        async function importDischargeScheduleFile(event) {
            const file = event.target.files?.[0];
            if (!file) return;
            try {
                if (!window.XLSX || typeof XLSX.read !== 'function') {
                    throw new Error('A biblioteca de leitura Excel não está carregada. Conecte-se à rede corporativa e tente novamente. O cronograma já carregado continuará disponível.');
                }
                if (file.size > 20 * 1024 * 1024) throw new Error('A planilha excede 20 MB.');
                const buffer = await file.arrayBuffer();
                const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
                const sheetName = workbook.SheetNames.find(name => String(name).trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase() === 'PRODUCAO X PRODUCAO');
                if (!sheetName) throw new Error('Não encontrei a aba “PRODUÇÃO X PRODUÇÃO” na planilha.');
                const ws = workbook.Sheets[sheetName];
                const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
                const headerIndex = rows.findIndex(row => row.some(value => String(value || '').toUpperCase().includes('FORNOS')) && row.some(value => Number(value) === 1));
                if (headerIndex < 0) throw new Error('Não encontrei a linha dos dias e do número dos fornos.');
                const header = rows[headerIndex];
                const normalizedHeader = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
                const detectedFurnaceColumn = header.findIndex(value => normalizedHeader(value).includes('FORNOS'));
                const furnaceColumn = detectedFurnaceColumn >= 0 ? detectedFurnaceColumn : 1;
                const monthRow = rows.slice(0, headerIndex + 1).flat();
                const monthNames = { JANEIRO:1, FEVEREIRO:2, MARCO:3, MARÇO:3, ABRIL:4, MAIO:5, JUNHO:6, JULHO:7, AGOSTO:8, SETEMBRO:9, OUTUBRO:10, NOVEMBRO:11, DEZEMBRO:12 };
                const monthName = monthRow.map(v => String(v || '').trim().toUpperCase()).find(v => monthNames[v]);
                const year = monthRow.map(Number).find(v => Number.isInteger(v) && v >= 2000 && v <= 2100);
                if (!monthName || !year) throw new Error('Não consegui identificar mês e ano no cabeçalho da planilha.');
                const monthNum = monthNames[monthName];
                const monthKey = `${year}-${String(monthNum).padStart(2, '0')}`;
                const dayColumns = header.map((value, col) => ({ day: Number(value), col })).filter(x => Number.isInteger(x.day) && x.day >= 1 && x.day <= 31);
                if (!dayColumns.length) throw new Error('Não encontrei os dias do mês no cabeçalho.');
                const plannedByDate = {};
                const furnacesFound = new Set();
                for (const row of rows.slice(headerIndex + 1)) {
                    const rowLabel = normalizedHeader(row[furnaceColumn]);
                    // A área REALIZADO começa após o bloco PROGRAMADO. Interrompe em TOTAL/DIAS/ESCALA
                    // e, como proteção extra, após ler os 38 fornos da tabela superior.
                    if (['TOTAL', 'DIAS', 'ESCALA', 'REALIZADO'].includes(rowLabel)) break;
                    const n = Number(row[furnaceColumn]);
                    if (!Number.isInteger(n) || n < 1 || n > 38) continue;
                    const code = `FR ${String(n).padStart(2, '0')}`;
                    if (furnacesFound.has(code)) continue;
                    furnacesFound.add(code);
                    dayColumns.forEach(({ day, col }) => {
                        const value = row[col];
                        if (value === 1 || String(value ?? '').trim() === '1') {
                            const date = `${monthKey}-${String(day).padStart(2, '0')}`;
                            (plannedByDate[date] ||= []).push(code);
                        }
                    });
                    if (furnacesFound.size === 38) break;
                }
                const markerCount = Object.values(plannedByDate).reduce((sum, list) => sum + list.length, 0);
                if (furnacesFound.size < 30 || markerCount === 0) throw new Error('A planilha não contém linhas válidas dos 38 fornos ou marcações “1” na área PROGRAMADO.');
                const importedAt = new Date().toISOString();
                const monthData = { month: monthKey, sourceName: file.name, importedAt, plannedByDate, plannedMarkers: markerCount, furnacesCovered: furnacesFound.size };
                dischargeSchedule = mergeDischargeSchedules(dischargeSchedule, { version:1, updatedAt:importedAt, months:{ [monthKey]:monthData } });
                cloudWrite('panel/discharge', dischargeSchedule);
                if (!dischargeScheduleSelectedDate || !dischargeScheduleSelectedDate.startsWith(monthKey)) {
                    const dayList = Object.keys(plannedByDate).sort();
                    dischargeScheduleSelectedDate = dayList[0] || `${monthKey}-01`;
                }
                appendAuditEvent('IMPORTAÇÃO', 'Cronograma de Descarga', monthKey,
                    `Importado ${file.name}: ${furnacesFound.size} fornos e ${markerCount} marcações de descarga em ${Object.keys(plannedByDate).length} dia(s).`);
                renderBoard();
                renderDashboard();
                showToast(`✅ Cronograma ${formatScheduleMonth(monthKey)} importado: ${markerCount} descarga(s) programada(s) em ${Object.keys(plannedByDate).length} dia(s).`);
            } catch (error) {
                showToast(`❌ Não foi possível importar o cronograma: ${error.message}`);
            } finally {
                event.target.value = '';
            }
        }

        function setDischargeScheduleDate(value) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return;
            dischargeScheduleSelectedDate = value;
            renderDashboard();
            renderBoard();
        }


        function setDischargeScheduleRelativeDay(offsetDays) {
            const d = new Date();
            d.setDate(d.getDate() + (Number(offsetDays) || 0));
            const value = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
            setDischargeScheduleDate(value);
        }

        function getDischargeFurnaceMaintenanceStatus(furnaceCode) {
            // Segurança prevalece: forno interditado nunca pode aparecer como livre.
            if (restrictedFurnaces.includes(furnaceCode)) {
                return { label: 'Acesso proibido', kind: 'restricted', pending: 0, overdue: 0 };
            }
            const pending = notes.filter(note => note.furnace === furnaceCode && !note.completed && !note.archived);
            // Ao entrar no Plano do Dia, o prazo original do Quadro Principal fica suspenso.
            const overdue = pending.filter(note => !note.inDailyPlan && getDeadlineInfo(note).isOverdue);
            if (overdue.length) return { label: `${overdue.length} vencida(s)`, kind: 'overdue', pending: pending.length, overdue: overdue.length };
            if (pending.length) return { label: `${pending.length} pendente(s)`, kind: 'pending', pending: pending.length, overdue: 0 };
            return { label: 'Livre', kind: 'free', pending: 0, overdue: 0 };
        }

        function renderDischargeScheduleCard() {
            const date = dischargeScheduleSelectedDate || getTodayISO();
            const monthKey = date.slice(0, 7);
            const monthData = dischargeSchedule?.months?.[monthKey];
            const isLoaded = Boolean(monthData);
            const scheduled = getScheduledFurnacesForDate(date);
            const listHtml = scheduled.length ? scheduled.map(code => {
                const status = getDischargeFurnaceMaintenanceStatus(code);
                const statusStyle = status.kind === 'restricted'
                    ? 'background:#dbeafe;color:#075985;border-color:#7dd3fc;'
                    : (status.kind === 'overdue'
                        ? 'background:#fee2e2;color:#991b1b;border-color:#fca5a5;'
                        : (status.kind === 'pending' ? 'background:#fff7ed;color:#9a3412;border-color:#fdba74;' : 'background:#dcfce7;color:#166534;border-color:#86efac;'));
                const statusPrefix = status.kind === 'restricted' ? '🚫 ' : (status.kind === 'overdue' ? '⚠ ' : (status.kind === 'free' ? '✓ ' : '• '));
                return `<button type="button" onclick="openFurnaceHistoryFromDashboard(${escapeJSAttribute(code)})" title="Abrir histórico de ${escapeHTML(code)}" style="display:inline-flex;flex-direction:column;align-items:flex-start;gap:4px;padding:8px 10px;border:1px solid #cbd5e1;background:#f8fafc;border-radius:8px;font-size:12px;font-weight:800;color:#1e293b;cursor:pointer;text-align:left;">
                    <span>${escapeHTML(code)} <span style="font-size:10px;color:#475569;font-weight:600;">${escapeHTML(getFurnaceTypeLabel(code))}</span></span>
                    <span style="display:inline-flex;padding:2px 6px;border:1px solid;border-radius:5px;font-size:10px;font-weight:800;${statusStyle}">${statusPrefix}${escapeHTML(status.label)}</span>
                </button>`;
            }).join('') : `<span style="font-size:12px; color:#64748b;">${isLoaded ? 'Nenhum forno marcado com “1” para esta data.' : 'Cronograma deste mês ainda não carregado.'}</span>`;
            const dateLabel = formatDateBR(date);
            return `<section class="dash-card" style="border-left:4px solid #2563eb;">
                <div class="dash-card-header" style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
                    <span class="dash-card-title">Programação de Descarga</span>
                    <span class="dash-card-note">Área PROGRAMADO • marcação “1”</span>
                </div>
                <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin:6px 0 12px;">
                    <label for="dischargeScheduleDate" style="font-size:12px; font-weight:800; color:#475569;">Data da programação</label>
                    <input type="date" id="dischargeScheduleDate" class="form-control" style="width:165px; padding:6px 8px;" value="${escapeHTML(date)}" onchange="setDischargeScheduleDate(this.value)" />
                    <button type="button" class="btn btn-outline" style="padding:6px 10px;" onclick="setDischargeScheduleRelativeDay(0)">Hoje</button>
                    <button type="button" class="btn btn-outline" style="padding:6px 10px;" onclick="setDischargeScheduleRelativeDay(1)">Amanhã</button>
                    <span style="font-size:12px; color:#64748b;">${isLoaded ? `Cronograma carregado: ${escapeHTML(formatScheduleMonth(monthKey))}` : 'Sem arquivo para o mês selecionado'}</span>
                </div>
                <div style="display:flex; align-items:baseline; gap:9px; flex-wrap:wrap; margin-bottom:10px;">
                    <strong style="font-size:25px; color:#0f172a;">${scheduled.length}</strong>
                    <span style="font-size:13px; font-weight:700; color:#475569;">forno(s) programado(s) para ${dateLabel}</span>
                </div>
                <div style="display:flex; gap:7px; flex-wrap:wrap;">${listHtml}</div>
                <div style="margin-top:6px;font-size:10px;color:#64748b;">Clique no forno para abrir seu histórico. A situação considera demandas estruturais ainda não concluídas.</div>
                <div style="margin-top:10px; display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; font-size:10.5px; color:#64748b;">
                    <span>Fonte: ${escapeHTML(monthData?.sourceName || 'Cronograma mensal ainda não importado')}</span>
                    <span>${monthData ? `${monthData.plannedMarkers || 0} marcações “1” no mês • ${monthData.furnacesCovered || 38} fornos lidos` : 'Importe a aba PRODUÇÃO X PRODUÇÃO para atualizar'}</span>
                </div>
            </section>`;
        }

        function openDashboardModal() {
            const now = new Date();
            const customEl = document.getElementById('dashCustomMonth');
            if (customEl && dashboardPeriod === 'customMonth' && !/^\d{4}-\d{2}$/.test(customEl.value)) {
                customEl.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            }
            updateDashboardPeriodButtons();
            renderDashboard();
            document.getElementById('dashboardModal').classList.add('open');
        }

        function closeDashboardModal() {
            document.getElementById('dashboardModal').classList.remove('open');
        }

        function setDashboardPeriod(period) {
            if (period === 'customMonth') {
                const customEl = document.getElementById('dashCustomMonth');
                if (!customEl || !/^\d{4}-(0[1-9]|1[0-2])$/.test(customEl.value)) {
                    const now = new Date();
                    if (customEl) customEl.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
                    showToast('Selecione um mês válido. O mês atual foi restaurado.');
                }
            } else {
                const customEl = document.getElementById('dashCustomMonth');
                if (customEl) customEl.value = '';
            }
            dashboardPeriod = period;
            updateDashboardPeriodButtons();
            renderDashboard();
        }

        function updateDashboardPeriodButtons() {
            ['currentMonth', 'lastMonth', 'last90', 'all'].forEach(key => {
                const btn = document.getElementById('dashPeriod-' + key);
                if (btn) btn.classList.toggle('active', dashboardPeriod === key);
            });
            const customEl = document.getElementById('dashCustomMonth');
            if (customEl) {
                customEl.setAttribute('aria-label', dashboardPeriod === 'customMonth' ? 'Mês personalizado ativo' : 'Selecionar mês personalizado');
                customEl.classList.toggle('dash-custom-active', dashboardPeriod === 'customMonth');
            }
        }

        function getDashboardPeriodSpec() {
            const now = new Date();
            const curYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const prevYM = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
            const rawCustomYM = document.getElementById('dashCustomMonth')?.value || '';
            const customYM = /^\d{4}-(0[1-9]|1[0-2])$/.test(rawCustomYM) ? rawCustomYM : curYM;

            if (dashboardPeriod === 'currentMonth') {
                return {
                    label: `Mês Atual (${formatMonthYearLabel(curYM)})`,
                    match: (iso) => String(iso || '').startsWith(curYM)
                };
            }
            if (dashboardPeriod === 'lastMonth') {
                return {
                    label: `Mês Passado (${formatMonthYearLabel(prevYM)})`,
                    match: (iso) => String(iso || '').startsWith(prevYM)
                };
            }
            if (dashboardPeriod === 'customMonth') {
                return {
                    label: `Mês Selecionado (${formatMonthYearLabel(customYM)})`,
                    match: (iso) => String(iso || '').startsWith(customYM)
                };
            }
            if (dashboardPeriod === 'last90') {
                const cutoffISO = offsetDateISO(-90);
                const todayISO = getTodayISO();
                return {
                    label: `Últimos 90 Dias (${formatDateBR(cutoffISO)} a ${formatDateBR(todayISO)})`,
                    match: (iso) => {
                        const dateISO = String(iso || '').slice(0, 10);
                        return dateISO >= cutoffISO && dateISO <= todayISO;
                    }
                };
            }
            return {
                label: 'Todo o Histórico Registrado',
                match: () => true
            };
        }

        function computeDashboardMetrics() {
            const spec = getDashboardPeriodSpec();
            const deadlineLimit = getDeadlineDays();

            // Coorte de demandas registradas no período (data de abertura/anotação)
            const periodNotes = notes.filter(n => spec.match(n.date));
            const periodCompleted = periodNotes.filter(n => n.completed || n.archived);
            const periodOpenMain = periodNotes.filter(n => !n.completed && !n.archived && !n.inDailyPlan && !n.inProductionPlan && !n.inCommunicationBoard);
            const periodOpenDaily = periodNotes.filter(n => !n.completed && !n.archived && n.inDailyPlan && !n.inProductionPlan && !n.inCommunicationBoard);
            const periodOpenProductionNotes = periodNotes.filter(n => !n.completed && !n.archived && n.inProductionPlan && !n.inCommunicationBoard);
            const periodOpenCommunication = periodNotes.filter(n => !n.completed && !n.archived && n.inCommunicationBoard && !n.inDailyPlan && !n.inProductionPlan);
            const unlinkedProductionInPeriod = productionItems.filter(item => !item.sourceNoteId && spec.match(item.openedDate || item.date));
            const unlinkedProductionCompleted = unlinkedProductionInPeriod.filter(item => item.completed || item.archived);
            const periodOpenProductionCards = unlinkedProductionInPeriod.filter(item => !item.completed && !item.archived);
            const periodOpenProduction = [...periodOpenProductionNotes, ...periodOpenProductionCards];
            const periodTotalCount = periodNotes.length + unlinkedProductionInPeriod.length;
            const periodCompletedCount = periodCompleted.length + unlinkedProductionCompleted.length;
            const completionRate = periodTotalCount ? Math.round((periodCompletedCount / periodTotalCount) * 100) : 0;

            // Tempo médio de conclusão inclui cartões Kanban sem vínculo com forno; os vinculados já estão representados na nota original.
            const completedInPeriod = notes.filter(n => (n.completed || n.archived) && spec.match(n.completedAt || n.date));
            const noteLeadTimes = completedInPeriod.map(n => diffDaysISO(n.date, n.completedAt || n.date)).filter(v => v !== null);
            const kanbanLeadTimes = unlinkedProductionCompleted.filter(item => spec.match(item.completedAt || item.openedDate || item.date))
                .map(item => diffDaysISO(item.openedDate || item.date, item.completedAt || item.date)).filter(v => v !== null);
            const leadTimes = [...noteLeadTimes, ...kanbanLeadTimes];
            const avgResolutionDays = leadTimes.length
                ? (leadTimes.reduce((acc, v) => acc + v, 0) / leadTimes.length)
                : null;

            // Situação atual em tempo real no quadro
            const currentMain = getActiveMainNotes();
            const currentDaily = getActiveDailyNotes();
            const currentKanbanLinked = getActiveKanbanLinkedNotes();
            const currentCommunicationLinked = getActiveCommunicationLinkedNotes();
            const trackedOpenFurnace = [...currentMain, ...currentKanbanLinked, ...currentCommunicationLinked];
            const currentOverdue = trackedOpenFurnace.filter(n => getDeadlineInfo(n).isOverdue);
            const currentOnTimeMain = trackedOpenFurnace.filter(n => !getDeadlineInfo(n).isOverdue);

            // Ranking de fornos mais reincidentes no período (ignora itens sem forno)
            const furnaceMap = new Map();
            const physicalFurnaceCodes = new Set(ALL_SLOTS.filter(slot => slot.isFurnace).map(slot => slot.code));
            periodNotes.forEach(n => {
                if (!n.furnace || !physicalFurnaceCodes.has(n.furnace)) return;
                if (!furnaceMap.has(n.furnace)) {
                    furnaceMap.set(n.furnace, { code: n.furnace, total: 0, done: 0, open: 0, daily: 0, overdue: 0 });
                }
                const entry = furnaceMap.get(n.furnace);
                entry.total++;
                if (n.completed || n.archived) entry.done++;
                else if (n.inDailyPlan) entry.daily++;
                else if (getDeadlineInfo(n).isOverdue) entry.overdue++;
                else { entry.open++; if (n.inProductionPlan) entry.kanban = (entry.kanban || 0) + 1; }
            });
            const furnaceRanking = [...furnaceMap.values()]
                .sort((a, b) => b.total - a.total || b.overdue - a.overdue || a.code.localeCompare(b.code));

            // Distribuição por Área / Responsável no período (agrupando sem diferenciar acentos/maiúsculas)
            const areaMap = new Map();
            periodNotes.forEach(n => {
                const areaLabel = (n.responsible || n.dailySector || 'Não informado').trim();
                const normKey = normalizeKey(areaLabel);
                if (!areaMap.has(normKey)) {
                    areaMap.set(normKey, { name: areaLabel, total: 0, done: 0, open: 0, daily: 0, overdue: 0 });
                } else {
                    const curr = areaMap.get(normKey);
                    const hasAccent = /[^\u0000-\u007f]/.test(areaLabel);
                    const currHasAccent = /[^\u0000-\u007f]/.test(curr.name);
                    if (hasAccent && !currHasAccent) curr.name = areaLabel;
                }
                const entry = areaMap.get(normKey);
                entry.total++;
                if (n.completed || n.archived) entry.done++;
                else if (n.inDailyPlan) entry.daily++;
                else if (getDeadlineInfo(n).isOverdue) entry.overdue++;
                else entry.open++;
            });
            const areaRanking = [...areaMap.values()]
                .sort((a, b) => (b.overdue + b.open + b.daily) - (a.overdue + a.open + a.daily) || b.total - a.total);

            // Evolução mensal (últimos 6 meses)
            const now = new Date();
            const monthlySeries = [];
            for (let i = 5; i >= 0; i--) {
                const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
                const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                const opened = notes.filter(n => String(n.date || '').startsWith(ym)).length;
                const closed = notes.filter(n => (n.completed || n.archived) && String(n.completedAt || n.date || '').startsWith(ym)).length;
                monthlySeries.push({
                    ym,
                    label: `${MONTHS_PT_SHORT[d.getMonth()]}/${String(d.getFullYear()).slice(-2)}`,
                    opened,
                    closed
                });
            }

            // Ações mais antigas em aberto atualmente (Quadro Principal + Plano do Dia)
            const oldestOpen = [...currentMain, ...currentDaily, ...currentKanbanLinked, ...currentCommunicationLinked]
                .map(n => ({ note: n, dl: getDeadlineInfo(n) }))
                .sort((a, b) => b.dl.daysElapsed - a.dl.daysElapsed || (a.note.date || '').localeCompare(b.note.date || ''))
                .slice(0, 5);

            return {
                spec,
                deadlineLimit,
                periodNotes,
                periodCompleted,
                periodCompletedCount,
                periodTotalCount,
                periodOpenMain,
                periodOpenDaily,
                periodOpenProduction,
                periodOpenCommunication,
                currentKanbanLinked,
                currentCommunicationLinked,
                completionRate,
                avgResolutionDays,
                completedCountForAvg: leadTimes.length,
                currentMain,
                currentDaily,
                currentOverdue,
                currentOnTimeMain,
                furnaceRanking,
                areaRanking,
                monthlySeries,
                oldestOpen
            };
        }

        function openFurnaceHistoryFromDashboard(furnaceCode) {
            closeDashboardModal();
            openTableModal(furnaceCode);
        }

        function openNoteFromDashboard(noteId) {
            const note = notes.find(n => n.id === noteId);
            closeDashboardModal();
            if (!note) return;
            if (note.inProductionPlan) {
                const linked = productionItems.find(item => item.sourceNoteId === noteId);
                if (linked) { openExtraNoteModal('production', linked.id); return; }
            }
            if (note.inCommunicationBoard) {
                const linked = communicationItems.find(item => item.sourceNoteId === noteId);
                if (linked) { openExtraNoteModal('communications', linked.id); return; }
            }
            openEditNoteModal(noteId, note.inDailyPlan ? 'daily' : 'main');
        }

        function filterBoardFromDashboard(statusFilter) {
            closeDashboardModal();
            setStatusFilter(statusFilter);
        }

        function renderDashboard() {
            const container = document.getElementById('dashboardContent');
            if (!container) return;

            const m = computeDashboardMetrics();
            const subtitle = document.getElementById('dashHeaderSubtitle');
            if (subtitle) {
                subtitle.textContent = `Período analisado: ${m.spec.label} • Base total: ${notes.length} registro(s) • Prazo de vencimento: ${m.deadlineLimit} dia(s)`;
            }

            const avgText = m.avgResolutionDays !== null
                ? `${m.avgResolutionDays.toFixed(1).replace('.', ',')}d`
                : '—';
            const avgSub = m.completedCountForAvg > 0
                ? `Base: ${m.completedCountForAvg} concluída(s) no período`
                : 'Conclua demandas no Plano do Dia ou no Kanban de Produção';

            const trackedCurrent = m.currentMain.length + m.currentKanbanLinked.length + m.currentCommunicationLinked.length;
            const overduePct = trackedCurrent
                ? Math.round((m.currentOverdue.length / trackedCurrent) * 100)
                : 0;

            const restrictedListStr = restrictedFurnaces.length
                ? restrictedFurnaces.slice(0, 4).join(', ') + (restrictedFurnaces.length > 4 ? ` +${restrictedFurnaces.length - 4}` : '')
                : 'Nenhum forno interditado';

            // 1. Ranking Fornos (Top 8)
            const topFurnaces = m.furnaceRanking.slice(0, 8);
            const maxFurnaceTotal = Math.max(1, ...topFurnaces.map(f => f.total));
            const furnaceBarsHtml = topFurnaces.length
                ? topFurnaces.map((f, idx) => {
                    const wOverdue = (f.overdue / maxFurnaceTotal) * 100;
                    const wOpen = (f.open / maxFurnaceTotal) * 100;
                    const wDaily = (f.daily / maxFurnaceTotal) * 100;
                    const wDone = (f.done / maxFurnaceTotal) * 100;
                    const isRestricted = restrictedFurnaces.includes(f.code);
                    return `
                        <div class="dash-bar-item clickable" onclick="openFurnaceHistoryFromDashboard(${escapeJSAttribute(f.code)})" title="Clique para ver o histórico de ${escapeHTML(f.code)}">
                            <div class="dash-bar-meta">
                                <span class="dash-bar-name">
                                    <span class="dash-rank-badge ${idx < 3 ? 'top' : ''}">${idx + 1}º</span>
                                    ${escapeHTML(f.code)}
                                    ${isRestricted ? '<span style="font-size:10px; color:#007ec6; font-weight:800;">🚫</span>' : ''}
                                </span>
                                <span class="dash-bar-stats">
                                    <strong>${f.total}</strong> total
                                    ${f.overdue ? `<span style="color:#dc2626;">• ${f.overdue} venc.</span>` : ''}
                                    ${f.done ? `<span style="color:#059669;">• ${f.done} concl.</span>` : ''}
                                </span>
                            </div>
                            <div class="dash-bar-track">
                                ${wOverdue ? `<div class="dash-seg-overdue" style="width:${wOverdue}%;"></div>` : ''}
                                ${wOpen ? `<div class="dash-seg-open" style="width:${wOpen}%;"></div>` : ''}
                                ${wDaily ? `<div class="dash-seg-daily" style="width:${wDaily}%;"></div>` : ''}
                                ${wDone ? `<div class="dash-seg-done" style="width:${wDone}%;"></div>` : ''}
                            </div>
                        </div>
                    `;
                }).join('')
                : `<div class="dash-empty">Nenhuma demanda vinculada a fornos neste período.</div>`;

            // 2. Pendências e Demandas por Área / Responsável (Top 8)
            const topAreas = m.areaRanking.slice(0, 8);
            const maxAreaTotal = Math.max(1, ...topAreas.map(a => a.total));
            const areaBarsHtml = topAreas.length
                ? topAreas.map(a => {
                    const pendingCount = a.overdue + a.open + a.daily;
                    const wOverdue = (a.overdue / maxAreaTotal) * 100;
                    const wOpen = (a.open / maxAreaTotal) * 100;
                    const wDaily = (a.daily / maxAreaTotal) * 100;
                    const wDone = (a.done / maxAreaTotal) * 100;
                    return `
                        <div class="dash-bar-item">
                            <div class="dash-bar-meta">
                                <span class="dash-bar-name">${escapeHTML(a.name)}</span>
                                <span class="dash-bar-stats">
                                    <strong>${pendingCount}</strong> pend. / ${a.done} concl.
                                    ${a.overdue ? `<span style="color:#dc2626;">(${a.overdue} venc.)</span>` : ''}
                                </span>
                            </div>
                            <div class="dash-bar-track">
                                ${wOverdue ? `<div class="dash-seg-overdue" style="width:${wOverdue}%;"></div>` : ''}
                                ${wOpen ? `<div class="dash-seg-open" style="width:${wOpen}%;"></div>` : ''}
                                ${wDaily ? `<div class="dash-seg-daily" style="width:${wDaily}%;"></div>` : ''}
                                ${wDone ? `<div class="dash-seg-done" style="width:${wDone}%;"></div>` : ''}
                            </div>
                        </div>
                    `;
                }).join('')
                : `<div class="dash-empty">Sem demandas registradas por área neste período.</div>`;

            // 3. Evolução Mensal (Últimos 6 meses)
            const maxMonthVal = Math.max(1, ...m.monthlySeries.flatMap(s => [s.opened, s.closed]));
            const monthlyHtml = m.monthlySeries.map(s => {
                const hOpen = s.opened ? Math.max(8, Math.round((s.opened / maxMonthVal) * 100)) : 3;
                const hClose = s.closed ? Math.max(8, Math.round((s.closed / maxMonthVal) * 100)) : 3;
                return `
                    <div class="dash-month-col" title="${s.label}: ${s.opened} registrada(s) / ${s.closed} concluída(s)">
                        <div class="dash-month-bars">
                            <div class="dash-vbar-wrap">
                                <span class="dash-vbar-val">${s.opened}</span>
                                <div class="dash-vbar opened" style="height:${hOpen}%;"></div>
                            </div>
                            <div class="dash-vbar-wrap">
                                <span class="dash-vbar-val">${s.closed}</span>
                                <div class="dash-vbar closed" style="height:${hClose}%;"></div>
                            </div>
                        </div>
                        <span class="dash-month-label">${s.label}</span>
                    </div>
                `;
            }).join('');

            // 4. Ações mais antigas em aberto atualmente
            const oldestHtml = m.oldestOpen.length
                ? m.oldestOpen.map(({ note, dl }) => {
                    const isOver = !note.inDailyPlan && dl.isOverdue;
                    const locLabel = note.inDailyPlan
                        ? `📋 ${note.dailySector || 'Plano do Dia'}${note.furnace ? ' (' + note.furnace + ')' : ''}`
                        : note.inProductionPlan ? `📅 Kanban • ${note.furnace || 'Sem forno'}`
                        : note.inCommunicationBoard ? `💬 Comunicações • ${note.furnace || 'Sem forno'}`
                        : `🔥 ${note.furnace || 'Quadro Principal'}`;
                    return `
                        <div class="dash-oldest-row ${isOver ? 'is-overdue' : ''}" onclick="openNoteFromDashboard(${escapeJSAttribute(note.id)})" title="Clique para abrir e editar esta demanda">
                            <div style="min-width:0; flex:1;">
                                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:2px;">
                                    <strong style="font-size:12px; color:#0f172a;">${escapeHTML(locLabel)}</strong>
                                    <span style="font-size:11px; color:#64748b;">• ${escapeHTML(note.responsible || 'Sem resp.')}</span>
                                    <span style="font-size:11px; color:#64748b;">• ${formatDateBR(note.date)}</span>
                                </div>
                                <div style="font-size:12px; color:#334155; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                                    ${escapeHTML(note.text)}
                                </div>
                            </div>
                            <span class="status-pill ${isOver ? 'overdue' : (note.inDailyPlan ? 'daily' : 'active')}">
                                ${isOver ? `⚠️ ${dl.daysElapsed}d` : `${dl.daysElapsed}d`}
                            </span>
                        </div>
                    `;
                }).join('')
                : `<div class="dash-empty">🎉 Nenhuma ação em aberto no momento!</div>`;

            // Resumo de distribuição atual por status
            const totalCurrentOpen = m.currentMain.length + m.currentDaily.length + m.currentKanbanLinked.length + m.currentCommunicationLinked.length;
            const pctOnTime = totalCurrentOpen ? Math.round((m.currentOnTimeMain.length / totalCurrentOpen) * 100) : 0;
            const pctOver = totalCurrentOpen ? Math.round((m.currentOverdue.length / totalCurrentOpen) * 100) : 0;
            const pctDaily = totalCurrentOpen ? Math.max(0, 100 - pctOnTime - pctOver) : 0;

            container.innerHTML = `
                <!-- KPIs Executivos -->
                <div class="dash-kpi-grid">
                    <div class="dash-kpi-card" style="--kpi-accent:#FF3700;">
                        <span class="dash-kpi-label">Registradas no Período</span>
                        <span class="dash-kpi-value">${m.periodTotalCount}</span>
                        <span class="dash-kpi-sub">${m.periodOpenMain.length} no forno • ${m.periodOpenDaily.length} no plano • ${m.periodOpenProduction.length} no Kanban • ${m.periodOpenCommunication.length} em Comunicações • ${m.periodCompletedCount} concluídas</span>
                    </div>

                    <div class="dash-kpi-card" style="--kpi-accent:#059669;">
                        <span class="dash-kpi-label">Concluídas das Registradas (${m.completionRate}%)</span>
                        <span class="dash-kpi-value" style="color:#059669;">${m.periodCompletedCount}</span>
                        <span class="dash-kpi-sub">Entre as demandas registradas no período</span>
                        <div class="dash-progress-track">
                            <div class="dash-progress-fill" style="width:${m.completionRate}%;"></div>
                        </div>
                    </div>

                    <div class="dash-kpi-card clickable" style="--kpi-accent:#dc2626;" onclick="filterBoardFromDashboard('overdue')" title="Clique para filtrar ações vencidas no Quadro Principal">
                        <span class="dash-kpi-label">Vencidas Agora (+${m.deadlineLimit}d)</span>
                        <span class="dash-kpi-value" style="color:${m.currentOverdue.length ? '#dc2626' : '#059669'};">${m.currentOverdue.length}</span>
                        <span class="dash-kpi-sub">${overduePct}% das ${trackedCurrent} demandas rastreadas por forno</span>
                    </div>

                    <div class="dash-kpi-card" style="--kpi-accent:#2563eb;">
                        <span class="dash-kpi-label">Tempo Médio Conclusão</span>
                        <span class="dash-kpi-value" style="color:#1e40af;">${avgText}</span>
                        <span class="dash-kpi-sub">${avgSub}</span>
                    </div>

                    <div class="dash-kpi-card clickable" style="--kpi-accent:#007ec6;" onclick="filterBoardFromDashboard('restricted')" title="Clique para destacar os fornos com Acesso Proibido no Quadro Principal">
                        <span class="dash-kpi-label">🚫 Acesso Proibido</span>
                        <span class="dash-kpi-value" style="color:#007ec6;">${restrictedFurnaces.length}</span>
                        <span class="dash-kpi-sub" title="${escapeHTML(restrictedFurnaces.join(', '))}">${escapeHTML(restrictedListStr)}</span>
                    </div>
                </div>

                <!-- Linha 1 de Gráficos: Fornos Reincidentes + Áreas -->
                <div class="dash-grid-2">
                    <div class="dash-card">
                        <div class="dash-card-header">
                            <span class="dash-card-title">🔥 Fornos Mais Reincidentes (Top 8)</span>
                            <span class="dash-card-note">Clique no forno para ver histórico</span>
                        </div>
                        <div class="dash-bar-list">${furnaceBarsHtml}</div>
                        <div class="dash-legend">
                            <span class="dash-legend-item"><i class="dash-dot" style="background:#dc2626;"></i>Vencida</span>
                            <span class="dash-legend-item"><i class="dash-dot" style="background:#f59e0b;"></i>No Forno</span>
                            <span class="dash-legend-item"><i class="dash-dot" style="background:#2563eb;"></i>Plano do Dia</span>
                            <span class="dash-legend-item"><i class="dash-dot" style="background:#10b981;"></i>Concluída</span>
                        </div>
                    </div>

                    <div class="dash-card">
                        <div class="dash-card-header">
                            <span class="dash-card-title">👥 Carga por Área / Responsável</span>
                            <span class="dash-card-note">Ordenado por pendências ativas</span>
                        </div>
                        <div class="dash-bar-list">${areaBarsHtml}</div>
                        <div class="dash-legend">
                            <span class="dash-legend-item"><i class="dash-dot" style="background:#dc2626;"></i>Vencida</span>
                            <span class="dash-legend-item"><i class="dash-dot" style="background:#f59e0b;"></i>No Forno</span>
                            <span class="dash-legend-item"><i class="dash-dot" style="background:#2563eb;"></i>Plano do Dia</span>
                            <span class="dash-legend-item"><i class="dash-dot" style="background:#10b981;"></i>Concluída</span>
                        </div>
                    </div>
                </div>

                <!-- Linha 2: Evolução 6 Meses + Gargalos / Ações Mais Antigas -->
                <div class="dash-grid-2">
                    <div class="dash-card">
                        <div class="dash-card-header">
                            <span class="dash-card-title">📅 Evolução Mensal — Registradas vs. Concluídas</span>
                            <span class="dash-card-note">Últimos 6 meses</span>
                        </div>
                        <div class="dash-monthly-chart">${monthlyHtml}</div>
                        <div class="dash-legend" style="justify-content:space-between;">
                            <div style="display:flex; gap:12px;">
                                <span class="dash-legend-item"><i class="dash-dot" style="background:#ea580c;"></i>Registradas no mês</span>
                                <span class="dash-legend-item"><i class="dash-dot" style="background:#059669;"></i>Concluídas no mês</span>
                            </div>
                            <span style="color:#64748b;">Saldo aberto atual: <strong>${totalCurrentOpen}</strong></span>
                        </div>
                    </div>

                    <div class="dash-card">
                        <div class="dash-card-header">
                            <span class="dash-card-title">⏳ Ações Mais Antigas em Aberto (Gargalos)</span>
                            <span class="dash-card-note">Top 5 atuais • clique para editar</span>
                        </div>
                        ${totalCurrentOpen > 0 ? `
                            <div>
                                <div class="dash-bar-track" style="height:8px; margin-bottom:5px;">
                                    <div class="dash-seg-overdue" style="width:${pctOver}%;" title="Vencidas: ${m.currentOverdue.length}"></div>
                                    <div class="dash-seg-open" style="width:${pctOnTime}%;" title="No Forno (no prazo): ${m.currentOnTimeMain.length}"></div>
                                    <div class="dash-seg-daily" style="width:${pctDaily}%;" title="No Plano do Dia: ${m.currentDaily.length}"></div>
                                </div>
                                <div style="display:flex; justify-content:space-between; font-size:11px; color:#475569; font-weight:700;">
                                    <span style="color:#dc2626;">Vencidas: ${m.currentOverdue.length}</span>
                                    <span style="color:#b45309;">No Forno (prazo): ${m.currentOnTimeMain.length}</span>
                                    <span style="color:#1d4ed8;">Plano do Dia: ${m.currentDaily.length}</span>
                                </div>
                            </div>
                        ` : ''}
                        <div class="dash-oldest-list">${oldestHtml}</div>
                    </div>
                </div>
            `;
        }

        function printDashboardReport() {
            document.body.classList.add('printing-dashboard');
            const cleanup = () => document.body.classList.remove('printing-dashboard');
            window.addEventListener('afterprint', cleanup, { once: true });
            window.print();
            setTimeout(cleanup, 1500);
        }

        function exportDashboardToExcel() {
            const m = computeDashboardMetrics();
            if (typeof XLSX === 'undefined') {
                const execRows = [
                    { 'Indicador': 'Período Analisado', 'Valor': m.spec.label },
                    { 'Indicador': 'Data da Extração', 'Valor': formatDateBR(getTodayISO()) },
                    { 'Indicador': 'Prazo de Vencimento Configurado', 'Valor': `${m.deadlineLimit} dias` },
                    { 'Indicador': 'Demandas Registradas no Período', 'Valor': m.periodTotalCount },
                    { 'Indicador': 'Concluídas entre as Registradas', 'Valor': m.periodCompletedCount },
                    { 'Indicador': 'Taxa de Conclusão das Registradas (%)', 'Valor': `${m.completionRate}%` },
                    { 'Indicador': 'Tempo Médio de Conclusão (dias)', 'Valor': m.avgResolutionDays !== null ? Number(m.avgResolutionDays.toFixed(1)) : 'N/A' },
                    { 'Indicador': 'Ativas no Quadro Principal (Hoje)', 'Valor': m.currentMain.length },
                    { 'Indicador': 'No Plano do Dia (Hoje)', 'Valor': m.currentDaily.length },
                    { 'Indicador': `Vencidas Atualmente (+${m.deadlineLimit}d)`, 'Valor': m.currentOverdue.length },
                    { 'Indicador': 'Fornos com Acesso Proibido (Hoje)', 'Valor': restrictedFurnaces.length ? restrictedFurnaces.join(', ') : 'Nenhum' }
                ];
                const furnaceRows = m.furnaceRanking.map((f, i) => ({
                    'Posição': i + 1, 'Forno': f.code, 'Acesso Proibido': restrictedFurnaces.includes(f.code) ? 'SIM' : 'Não',
                    'Total no Período': f.total, 'Vencidas': f.overdue, 'Ativas no Forno': f.open,
                    'No Plano do Dia': f.daily, 'Concluídas': f.done
                }));
                const areaRows = m.areaRanking.map(a => ({
                    'Área / Responsável': a.name, 'Total no Período': a.total,
                    'Pendentes Totais': a.overdue + a.open + a.daily, 'Vencidas': a.overdue,
                    'Ativas no Forno': a.open, 'No Plano do Dia': a.daily, 'Concluídas': a.done
                }));
                const monthRows = m.monthlySeries.map(s => ({
                    'Mês': s.label, 'Demandas Registradas': s.opened, 'Demandas Concluídas': s.closed,
                    'Saldo (Registradas - Concluídas)': s.opened - s.closed
                }));
                downloadExcelXmlWorkbook(`UPE_Fazendinha_Indicadores_${getTodayISO()}.xml`, [
                    { name: 'Resumo_Indicadores', rows: execRows },
                    { name: 'Ranking_Fornos', rows: furnaceRows.length ? furnaceRows : [{ 'Aviso': 'Sem dados no período' }] },
                    { name: 'Por_Area_Responsavel', rows: areaRows.length ? areaRows : [{ 'Aviso': 'Sem dados no período' }] },
                    { name: 'Evolucao_6_Meses', rows: monthRows },
                    { name: 'Visao_Integrada', rows: exportIntegratedDataRows() },
                    { name: 'Auditoria', rows: auditLog.slice(-1000).map(e => ({ 'Data/Hora': e.at, 'Operador': e.operator, 'Ação': e.action, 'Painel': e.entity, 'Descrição': e.description })) },
                    { name: 'Ciencia_Comunicacoes', rows: communicationItems.flatMap(item => {
                        const acknowledgements = new Map((item.acknowledgements || []).map(a => [normalizeKey(a.operator), a]));
                        const expected = splitReaderNames(item.requiredReaders || []);
                        return expected.length ? expected.map(name => { const a = acknowledgements.get(normalizeKey(name)); return { 'Comunicado': item.text, 'Pessoa esperada': name, 'Status': a ? 'Confirmado' : 'Pendente', 'Operador que confirmou': a?.operator || '', 'Data/Hora': a?.at || '' }; }) : (item.acknowledgements || []).map(a => ({ 'Comunicado': item.text, 'Pessoa esperada': 'Não definida', 'Status': 'Confirmado', 'Operador que confirmou': a.operator, 'Data/Hora': a.at }));
                    }) }
                ]);
                showToast('📄 Excel externo indisponível. Relatório gerencial exportado em arquivo Excel (.xls) offline com 7 abas formatadas.');
                return;
            }
            const wb = XLSX.utils.book_new();

            // Aba 1: Resumo Executivo
            const execRows = [
                { 'Indicador': 'Período Analisado', 'Valor': m.spec.label },
                { 'Indicador': 'Data da Extração', 'Valor': formatDateBR(getTodayISO()) },
                { 'Indicador': 'Prazo de Vencimento Configurado', 'Valor': `${m.deadlineLimit} dias` },
                { 'Indicador': 'Demandas Registradas no Período', 'Valor': m.periodTotalCount },
                { 'Indicador': 'Concluídas entre as Registradas', 'Valor': m.periodCompletedCount },
                { 'Indicador': 'Taxa de Conclusão das Registradas (%)', 'Valor': `${m.completionRate}%` },
                { 'Indicador': 'Tempo Médio de Conclusão (dias)', 'Valor': m.avgResolutionDays !== null ? Number(m.avgResolutionDays.toFixed(1)) : 'N/A' },
                { 'Indicador': 'Ativas no Quadro Principal (Hoje)', 'Valor': m.currentMain.length },
                { 'Indicador': 'No Plano do Dia (Hoje)', 'Valor': m.currentDaily.length },
                { 'Indicador': `Vencidas Atualmente (+${m.deadlineLimit}d)`, 'Valor': m.currentOverdue.length },
                { 'Indicador': 'Fornos com Acesso Proibido (Hoje)', 'Valor': restrictedFurnaces.length ? restrictedFurnaces.join(', ') : 'Nenhum' }
            ];
            const wsExec = XLSX.utils.json_to_sheet(execRows);
            wsExec['!cols'] = [{ wch: 38 }, { wch: 36 }];
            XLSX.utils.book_append_sheet(wb, wsExec, 'Resumo_Indicadores');

            // Aba 2: Ranking Fornos
            const furnaceRows = m.furnaceRanking.map((f, i) => ({
                'Posição': i + 1,
                'Forno': f.code,
                'Acesso Proibido': restrictedFurnaces.includes(f.code) ? 'SIM' : 'Não',
                'Total no Período': f.total,
                'Vencidas': f.overdue,
                'Ativas no Forno': f.open,
                'No Plano do Dia': f.daily,
                'Concluídas': f.done
            }));
            const wsFurn = XLSX.utils.json_to_sheet(furnaceRows.length ? furnaceRows : [{ 'Aviso': 'Sem dados no período' }]);
            wsFurn['!cols'] = [{ wch: 10 }, { wch: 12 }, { wch: 16 }, { wch: 18 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 12 }];
            XLSX.utils.book_append_sheet(wb, wsFurn, 'Ranking_Fornos');

            // Aba 3: Por Área / Responsável
            const areaRows = m.areaRanking.map(a => ({
                'Área / Responsável': a.name,
                'Total no Período': a.total,
                'Pendentes Totais': a.overdue + a.open + a.daily,
                'Vencidas': a.overdue,
                'Ativas no Forno': a.open,
                'No Plano do Dia': a.daily,
                'Concluídas': a.done
            }));
            const wsArea = XLSX.utils.json_to_sheet(areaRows.length ? areaRows : [{ 'Aviso': 'Sem dados no período' }]);
            wsArea['!cols'] = [{ wch: 24 }, { wch: 18 }, { wch: 18 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 12 }];
            XLSX.utils.book_append_sheet(wb, wsArea, 'Por_Area_Responsavel');

            // Aba 4: Evolução Mensal
            const monthRows = m.monthlySeries.map(s => ({
                'Mês': s.label,
                'Demandas Registradas': s.opened,
                'Demandas Concluídas': s.closed,
                'Saldo (Registradas - Concluídas)': s.opened - s.closed
            }));
            const wsMonth = XLSX.utils.json_to_sheet(monthRows);
            wsMonth['!cols'] = [{ wch: 12 }, { wch: 18 }, { wch: 20 }, { wch: 28 }];
            XLSX.utils.book_append_sheet(wb, wsMonth, 'Evolucao_6_Meses');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportIntegratedDataRows()), 'Visao_Integrada');
            const auditRows = auditLog.slice(-1000).map(e => ({ 'Data/Hora': e.at, 'Operador': e.operator, 'Ação': e.action, 'Painel': e.entity, 'Descrição': e.description }));
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(auditRows.length ? auditRows : [{ 'Aviso': 'Sem eventos de auditoria' }]), 'Auditoria');
            const dashboardAckRows = communicationItems.flatMap(item => {
                const acknowledged = new Map((item.acknowledgements || []).map(a => [normalizeKey(a.operator), a]));
                const expected = splitReaderNames(item.requiredReaders || []);
                return expected.length ? expected.map(name => { const a = acknowledged.get(normalizeKey(name)); return { 'Comunicado': item.text, 'Pessoa esperada': name, 'Status': a ? 'Confirmado' : 'Pendente', 'Operador que confirmou': a?.operator || '', 'Data/Hora': a?.at || '' }; }) : (item.acknowledgements || []).map(a => ({ 'Comunicado': item.text, 'Pessoa esperada': 'Não definida', 'Status': 'Confirmado', 'Operador que confirmou': a.operator, 'Data/Hora': a.at }));
            });
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dashboardAckRows.length ? dashboardAckRows : [{ 'Aviso': 'Sem confirmações de ciência' }]), 'Ciencia_Comunicacoes');

            const filename = `UPE_Fazendinha_Indicadores_${getTodayISO()}.xlsx`;
            XLSX.writeFile(wb, filename);
            showToast(`📊 Relatório gerencial ${filename} exportado com 7 abas!`);
        }

        /* ----------------------------------------------------------------------
           12. CONFIGURAÇÕES, POWER AUTOMATE E DISPARO DE ALERTAS
           ---------------------------------------------------------------------- */
        function openSettingsModal() {
            document.getElementById('cfgDeadlineDays').value = getDeadlineDays();
            document.getElementById('cfgWebhookUrl').value = automationConfig.webhookUrl || '';
            document.getElementById('cfgFallbackEmail').value = automationConfig.fallbackEmail || '';
            document.getElementById('cfgAutoSendOnLoad').checked = Boolean(automationConfig.autoSendOnLoad);
            document.getElementById('cfgDischargeCellAlertEnabled').checked = Boolean(dischargeCellAlertEnabled);
            const furnaceTypeCode = document.getElementById('cfgFurnaceTypeCode');
            if (furnaceTypeCode && !furnaceTypeCode.options.length) {
                furnaceTypeCode.innerHTML = Array.from({length:38}, (_,i) => {
                    const code = `FR ${String(i+1).padStart(2,'0')}`;
                    return `<option value="${code}">${code}</option>`;
                }).join('');
            }
            updateFurnaceTypeEditor();

            const container = document.getElementById('areaEmailsContainer');
            container.innerHTML = '';
            (automationConfig.areas || []).forEach(item => addAreaEmailRow(item.area, item.email));

            const authStatusEl = document.getElementById('cfgAuthPasswordStatus');
            if (authStatusEl) authStatusEl.textContent = (window.FB && window.FB.hasAdmin())
                ? 'Senha da equipe já definida (guardada no Firebase só como hash).'
                : 'Nenhuma senha definida ainda — ela será criada na primeira ação protegida.';
            const authCurrentEl = document.getElementById('cfgAuthCurrentPassword');
            const authNewEl = document.getElementById('cfgAuthNewPassword');
            if (authCurrentEl) authCurrentEl.value = '';
            if (authNewEl) authNewEl.value = '';
            document.getElementById('settingsModal').classList.add('open');
        }

        function closeSettingsModal() {
            document.getElementById('settingsModal').classList.remove('open');
        }

        function addAreaEmailRow(area, email) {
            const container = document.getElementById('areaEmailsContainer');
            const row = document.createElement('div');
            row.className = 'area-row';
            row.innerHTML = `
                <input type="text" class="form-control area-name-input" placeholder="Área / Responsável" value="${escapeHTML(area)}" />
                <input type="text" class="form-control area-email-input" placeholder="email@arcelormittal.com.br" value="${escapeHTML(email)}" />
                <button type="button" class="btn btn-outline" style="padding:6px; justify-content:center; color:#dc2626;" onclick="this.parentElement.remove()" title="Remover linha">✕</button>
            `;
            container.appendChild(row);
        }

        function saveSettingsModal() {
            const daysVal = parseInt(document.getElementById('cfgDeadlineDays').value, 10);
            if (!Number.isFinite(daysVal) || daysVal < 1 || daysVal > 365) {
                showToast('Informe um prazo válido entre 1 e 365 dias.');
                return false;
            }

            const webhookUrl = document.getElementById('cfgWebhookUrl').value.trim();
            if (webhookUrl) {
                let parsedWebhook;
                try { parsedWebhook = new URL(webhookUrl); }
                catch (_) { showToast('Informe uma URL válida do Power Automate.'); return false; }
                if (parsedWebhook.protocol !== 'https:') {
                    showToast('A URL do Power Automate deve começar com https://.');
                    return false;
                }
            }

            const fallbackEmailRaw = document.getElementById('cfgFallbackEmail').value.trim();
            if (!validateEmailField(fallbackEmailRaw, 'E-mail Padrão / Cópia Geral')) return false;

            const areas = [];
            for (const r of document.querySelectorAll('#areaEmailsContainer .area-row')) {
                const area = (r.querySelector('.area-name-input')?.value || '').trim();
                const email = (r.querySelector('.area-email-input')?.value || '').trim();
                if (!validateEmailField(email, `Área ${area || '(sem nome)'}`)) return false;
                if (email && !area) {
                    showToast('Informe o nome da área para o endereço de e-mail cadastrado.');
                    return false;
                }
                if (area) areas.push({ area, email });
            }

            automationConfig = sanitizeAutomationConfig({
                deadlineDays: daysVal,
                webhookUrl,
                fallbackEmail: fallbackEmailRaw,
                autoSendOnLoad: document.getElementById('cfgAutoSendOnLoad').checked,
                areas
            });
            dischargeCellAlertEnabled = document.getElementById('cfgDischargeCellAlertEnabled').checked;
            // Só neste navegador: webhook, e-mail padrão, envio automático.
            saveLocalAutomationPart();
            // Compartilhado com a equipe (Firebase, panel/settings): prazo,
            // alerta de descarga, áreas e turma padrão.
            cloudWrite('panel/settings', {
                deadlineDays: daysVal,
                dischargeAlert: dischargeCellAlertEnabled,
                areas,
                defaultShift: governanceSettings.defaultShift || 'TURMA A',
                updatedAt: new Date().toISOString(),
                updatedBy: getCurrentOperator()
            });
            refreshResponsibleDatalist();
            renderBoard();
            if (document.getElementById('dashboardModal')?.classList.contains('open')) renderDashboard();
            appendAuditEvent('CONFIGURAÇÕES ATUALIZADAS', 'Sistema', '', `Configurações de prazo, alertas de descarga e e-mails atualizadas; destaque no Quadro Principal ${dischargeCellAlertEnabled ? 'ativado' : 'desativado'}; ${areas.length} área(s) cadastrada(s).`);
            closeSettingsModal();
            showToast(`✅ Configurações salvas! Prazo definido para ${daysVal} dia(s).`);
            return true;
        }

        function dispatchOverdueAfterApplyingSettings() {
            // Não dispara com URL/e-mails antigos: valida e aplica primeiro o que está na tela.
            if (!saveSettingsModal()) return;
            dispatchOverdueEmails(false);
        }

        function splitEmails(raw) {
            const emailPattern = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;
            const unique = new Map();
            String(raw || '').split(/[;,\n]+/).map(value => value.trim()).forEach(email => {
                if (emailPattern.test(email)) unique.set(email.toLowerCase(), email);
            });
            return [...unique.values()];
        }

        function getInvalidEmailTokens(raw) {
            const emailPattern = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;
            return String(raw || '').split(/[;,\n]+/).map(value => value.trim()).filter(token => token && !emailPattern.test(token));
        }

        function validateEmailField(raw, label) {
            const invalid = getInvalidEmailTokens(raw);
            if (!invalid.length) return true;
            showToast(`E-mail inválido em ${label}: ${invalid.slice(0, 3).join(', ')}${invalid.length > 3 ? '…' : ''}`);
            return false;
        }


        function getRegisteredConfigEmails() {
            const set = new Set();
            (automationConfig && automationConfig.areas ? automationConfig.areas : []).forEach(a => {
                splitEmails(a.email).forEach(e => set.add(e));
            });
            splitEmails(automationConfig && automationConfig.fallbackEmail).forEach(e => set.add(e));
            return [...set];
        }

        function getDailyPlanRecipients(extraRawTo = null, extraRawCc = null) {
            const toSource = extraRawTo !== null ? extraRawTo : emailConfig.to;
            const ccSource = extraRawCc !== null ? extraRawCc : emailConfig.cc;
            const cc = splitEmails(ccSource);
            const ccSet = new Set(cc.map(email => email.toLowerCase()));
            const toMap = new Map();
            [...getRegisteredConfigEmails(), ...splitEmails(toSource)].forEach(email => {
                const key = email.toLowerCase();
                if (!ccSet.has(key)) toMap.set(key, email);
            });
            return { to: [...toMap.values()], cc };
        }

        function getAllRegisteredEmails(extraRawTo = null, extraRawCc = null) {
            const recipients = getDailyPlanRecipients(extraRawTo, extraRawCc);
            return [...recipients.to, ...recipients.cc];
        }

        function resolveOverdueRecipientsForNote(note) {
            const resp = normalizeKey(note.responsible || '');
            let areaConfig = null;
            if (resp && automationConfig && Array.isArray(automationConfig.areas)) {
                areaConfig = automationConfig.areas.find(a => normalizeKey(a.area) === resp && splitEmails(a.email).length);
                if (!areaConfig) {
                    areaConfig = automationConfig.areas
                        .filter(a => {
                            const areaKey = normalizeKey(a.area);
                            return splitEmails(a.email).length && areaKey && (resp.includes(areaKey) || areaKey.includes(resp));
                        })
                        .sort((a, b) => normalizeKey(b.area).length - normalizeKey(a.area).length)[0] || null;
                }
            }
            const fallback = splitEmails(automationConfig && automationConfig.fallbackEmail);
            const areaTo = areaConfig ? splitEmails(areaConfig.email) : [];
            const to = areaTo.length ? areaTo : fallback;
            const toKeys = new Set(to.map(email => email.toLowerCase()));
            const cc = areaTo.length ? fallback.filter(email => !toKeys.has(email.toLowerCase())) : [];
            return { to, cc };
        }

        // Compatibilidade com chamadas antigas: devolve apenas os destinatários principais válidos.
        function resolveEmailForNote(note) {
            return resolveOverdueRecipientsForNote(note).to.join(';');
        }

        async function callPowerAutomateWebhook(para, assunto, corpoHtml, customUrl, cc = '') {
            const url = (customUrl !== undefined ? customUrl : (automationConfig && automationConfig.webhookUrl) || '').trim();
            if (!url) throw new Error('URL do Power Automate ainda não configurada em ⚙️ Configurações.');
            let parsedUrl;
            try { parsedUrl = new URL(url); } catch (_) { throw new Error('A URL do Power Automate é inválida.'); }
            if (parsedUrl.protocol !== 'https:') throw new Error('A URL do Power Automate deve utilizar HTTPS.');
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ para, cc, assunto, corpo: corpoHtml })
            });
            if (!res.ok) throw new Error(`Power Automate retornou HTTP ${res.status}`);
            return true;
        }

        async function sendTestWebhookEmail() {
            const url = (document.getElementById('cfgWebhookUrl').value || '').trim();
            const fallbackVal = (document.getElementById('cfgFallbackEmail').value || '').trim();
            const domAreaEmails = [];
            document.querySelectorAll('#areaEmailsContainer .area-email-input').forEach(inp => {
                splitEmails(inp.value).forEach(e => domAreaEmails.push(e));
            });
            const target = splitEmails(fallbackVal)[0] || domAreaEmails[0] || getAllRegisteredEmails()[0] || '';
            if (!url) { showToast('⚠️ Cole primeiro a URL HTTP do Power Automate para testar.'); return; }
            if (!target) { showToast('⚠️ Preencha ao menos um e-mail válido (Padrão ou Área) para receber o teste.'); return; }

            const btn = document.getElementById('btnTestWebhook');
            if (btn) btn.disabled = true;

            try {
                const html = `
                    <div style="font-family:Segoe UI,Arial,sans-serif; max-width:600px; border:1px solid #e2e8f0; border-radius:8px; overflow:hidden;">
                        <div style="background:#0f172a; color:#fff; padding:16px 20px; border-bottom:4px solid #FF3700;">
                            <strong>UPE FAZENDINHA — ArcelorMittal</strong><br>
                            <span style="font-size:12px; color:#cbd5e1;">Teste de Integração de Alertas Automáticos</span>
                        </div>
                        <div style="padding:18px 20px; color:#1e293b; font-size:14px;">
                            Olá!<br><br>
                            A conexão entre o painel <strong>GESTÃO ESTRUTURAL - UPE - FAZENDINHA</strong> e o <strong>Power Automate</strong> está funcionando perfeitamente!
                        </div>
                    </div>
                `;
                await callPowerAutomateWebhook(target, '✅ [TESTE] Painel UPE Fazendinha conectado ao Power Automate', html, url);
                showToast(`✅ E-mail de teste enviado para ${target}!`);
            } catch (err) {
                showToast(`❌ Erro no envio de teste: ${err.message}`);
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        async function dispatchOverdueEmails(silent = false) {
            if (isDispatchingOverdue) return;
            const url = (automationConfig && automationConfig.webhookUrl || '').trim();
            if (!url) {
                if (!silent) showToast('⚠️ Configure a URL do Power Automate em ⚙️ Configurações para disparo automático.');
                return;
            }

            const overdue = getTrackedFurnaceOpenNotes().filter(n => getDeadlineInfo(n).isOverdue && !n.notifiedOverdue);
            if (!overdue.length) {
                if (!silent) showToast('✅ Não há ações vencidas pendentes de notificação.');
                return;
            }

            isDispatchingOverdue = true;
            let sentCount = 0;
            let missingEmailCount = 0;
            let failedCount = 0;
            const sentIds = new Set();

            try {
                for (const note of overdue) {
                    const recipients = resolveOverdueRecipientsForNote(note);
                    const to = recipients.to.join(';');
                    const cc = recipients.cc.join(';');
                    if (!to) {
                        missingEmailCount++;
                        continue;
                    }
                    const dl = getDeadlineInfo(note);
                    const subject = `🚨 [PRAZO VENCIDO +${dl.limit}D] ${note.furnace || 'Quadro Principal'} - UPE Fazendinha`;
                    const bodyHtml = `
                        <div style="font-family:Segoe UI,Arial,sans-serif; max-width:620px; border:1px solid #e2e8f0; border-radius:8px; overflow:hidden;">
                            <div style="background:#0f172a; color:#ffffff; padding:16px 20px; border-bottom:4px solid #FF3700;">
                                <div style="font-size:16px; font-weight:700;">GESTÃO ESTRUTURAL - UPE - FAZENDINHA</div>
                                <div style="font-size:12px; color:#fca5a5; margin-top:2px;">ALERTA AUTOMÁTICO DE AÇÃO VENCIDA (+${dl.limit} DIAS)</div>
                            </div>
                            <div style="padding:18px 20px; color:#1e293b; font-size:14px;">
                                <table style="width:100%; border-collapse:collapse; font-size:13.5px;">
                                    <tr><td style="padding:6px 0; color:#64748b; width:140px;"><strong>Forno / Local:</strong></td><td style="padding:6px 0;"><strong>${escapeHTML(note.furnace || 'Geral')}</strong></td></tr>
                                    <tr><td style="padding:6px 0; color:#64748b;"><strong>Responsável:</strong></td><td style="padding:6px 0;">${escapeHTML(note.responsible || 'Não informado')}</td></tr>
                                    <tr><td style="padding:6px 0; color:#64748b;"><strong>Data da Ação:</strong></td><td style="padding:6px 0;">${formatDateBR(note.date)} (${dl.daysElapsed} dias decorridos)</td></tr>
                                    <tr><td style="padding:6px 0; color:#64748b;"><strong>Demanda:</strong></td><td style="padding:6px 0;">${escapeHTML(note.text)}</td></tr>
                                </table>
                            </div>
                        </div>
                    `;
                    try {
                        await callPowerAutomateWebhook(to, subject, bodyHtml, undefined, cc);
                        sentIds.add(note.id);
                        sentCount++;
                    } catch (e) {
                        failedCount++;
                        console.warn('Falha ao notificar post-it:', note.id, e);
                    }
                }

                if (sentIds.size > 0) {
                    saveNotes(notes.map(n => sentIds.has(n.id) ? { ...n, notifiedOverdue: true } : n));
                    const extraMsg = failedCount ? ` (${failedCount} com erro de envio)` : '';
                    showToast(`🚀 ${sentCount} alerta(s) de prazo vencido enviado(s) automaticamente!${extraMsg}`);
                } else if (!silent) {
                    if (failedCount > 0) {
                        showToast(`❌ Falha ao conectar ao Power Automate em ${failedCount} envio(s). Verifique a URL HTTP.`);
                    } else if (missingEmailCount > 0) {
                        showToast('⚠️ Nenhum e-mail encontrado para os responsáveis vencidos. Cadastre em ⚙️ Configurações.');
                    }
                }
            } finally {
                isDispatchingOverdue = false;
            }
        }

        /* ----------------------------------------------------------------------
           13. ENVIO DO PLANO DO DIA (TODOS OS E-MAILS + OUTLOOK MANUAL)
           ---------------------------------------------------------------------- */
        function getDailyPlanEmailScope() {
            const dateFilter = document.getElementById('dailyPlanDateFilter')?.value || '';
            const selectedDate = dateFilter || '';
            const selectedShift = document.getElementById('dailyPlanShiftFilter')?.value || 'all';
            const shiftLabel = selectedShift === 'all' ? 'Todas as turmas' : getTurmaDisplayLabel(selectedShift);
            const dateLabel = selectedDate ? `Data ${formatDateBR(selectedDate)}` : 'Todas as datas';
            const label = `${dateLabel} • ${shiftLabel}`;
            return { selectedDate, dateLabel, selectedShift, shiftLabel, label, isFiltered: selectedShift !== 'all' || Boolean(selectedDate && selectedDate !== getTodayISO()), isAllDates: !selectedDate };
        }

        function buildDailyPlanPlainText() {
            const scope = getDailyPlanEmailScope();
            const todayBR = scope.selectedDate ? formatDateBR(scope.selectedDate) : 'Todas as datas';
            const activeDaily = getFilteredDailyNotes();
            let lines = [
                `PLANO DO DIA — UPE FAZENDINHA (${todayBR})`,
                `FILTRO DO ENVIO: ${scope.label}`,
                '==================================================',
                ''
            ];

            DAILY_SECTORS.forEach(sector => {
                const items = activeDaily.filter(n => (n.dailySector || 'OPERAÇÃO') === sector);
                lines.push(`▸ ${sector} (${items.length}):`);
                if (!items.length) {
                    lines.push('   - Sem demandas registradas para o filtro selecionado.');
                } else {
                    items.forEach((n, idx) => {
                        const origin = n.furnace ? `[${n.furnace}] ` : '';
                        const resp = n.responsible ? ` (Resp: ${n.responsible})` : '';
                        const schedule = ` [${formatDateBR(n.plannedFor || n.date)} • ${getTurmaDisplayLabel(n.shift || 'TURMA A')}]`;
                        lines.push(`   ${idx + 1}. ${origin}${n.text}${resp}${schedule}`);
                    });
                }
                lines.push('');
            });

            lines.push('Atenciosamente,');
            lines.push('Gestão Estrutural — UPE Fazendinha | ArcelorMittal');
            return lines.join('\n');
        }

        function buildDailyPlanHtmlBody() {
            const scope = getDailyPlanEmailScope();
            const todayBR = scope.selectedDate ? formatDateBR(scope.selectedDate) : 'Todas as datas';
            const activeDaily = getFilteredDailyNotes();

            let sectionsHtml = '';
            DAILY_SECTORS.forEach(sector => {
                const items = activeDaily.filter(n => (n.dailySector || 'OPERAÇÃO') === sector);
                const listHtml = items.length
                    ? items.map(n => `
                        <li style="margin-bottom:6px;">
                            ${n.furnace ? `<span style="background:#1e293b; color:#fff; padding:1px 6px; border-radius:4px; font-size:11px; font-weight:700; margin-right:6px;">${escapeHTML(n.furnace)}</span>` : ''}
                            <span>${escapeHTML(n.text)}</span>
                            ${n.responsible ? `<span style="color:#64748b; font-size:12px;"> — Resp: ${escapeHTML(n.responsible)}</span>` : ''}
                        </li>
                    `).join('')
                    : `<li style="color:#94a3b8; font-style:italic;">Sem demandas registradas para o filtro selecionado.</li>`;

                sectionsHtml += `
                    <div style="margin-bottom:14px; border:1px solid #e2e8f0; border-radius:6px; overflow:hidden;">
                        <div style="background:#2e4c7d; color:#ffffff; padding:7px 12px; font-weight:700; font-size:13px;">
                            ${escapeHTML(sector)} (${items.length})
                        </div>
                        <ul style="margin:0; padding:10px 14px 10px 28px; background:#ffffff; color:#1e293b; font-size:13.5px;">
                            ${listHtml}
                        </ul>
                    </div>
                `;
            });

            return `
                <div style="font-family:Segoe UI,Arial,sans-serif; max-width:680px; margin:0 auto; border:1px solid #cbd5e1; border-radius:10px; overflow:hidden;">
                    <div style="background:#0f172a; color:#ffffff; padding:18px 22px; border-bottom:4px solid #FF3700;">
                        <div style="font-size:18px; font-weight:800;">PLANO DO DIA — UPE FAZENDINHA</div>
                        <div style="font-size:12.5px; color:#cbd5e1; margin-top:3px;">ArcelorMittal • Filtro aplicado: ${escapeHTML(scope.label)}</div>
                    </div>
                    <div style="padding:18px 22px; background:#f8fafc;">
                        ${sectionsHtml}
                    </div>
                </div>
            `;
        }

        function refreshDailyEmailSummary() {
            const toVal = document.getElementById('dailyEmailTo')?.value || '';
            const ccVal = document.getElementById('dailyEmailCc')?.value || '';
            const recipients = getDailyPlanRecipients(toVal, ccVal);
            const total = recipients.to.length + recipients.cc.length;

            const btn = document.getElementById('btnSendDailyAuto');
            const summary = document.getElementById('dailyEmailSummaryInfo');
            if (btn) btn.textContent = `🚀 Enviar Agora (${total})`;
            if (summary) {
                summary.innerHTML = total
                    ? `<strong>${total} destinatário(s)</strong> (áreas + padrão + extras):<br><span style="font-size:11.5px;"><strong>Para:</strong> ${escapeHTML(recipients.to.join('; ') || '—')}<br><strong>CC:</strong> ${escapeHTML(recipients.cc.join('; ') || '—')}</span>`
                    : `Nenhum e-mail válido cadastrado. Informe endereços em <strong>Para</strong> ou em <strong>⚙️ Configurações</strong>.`;
            }
        }

        function openDailyEmailModal() {
            const scope = getDailyPlanEmailScope();
            const scopeSuffix = scope.selectedShift === 'all' ? '' : ` - ${scope.shiftLabel.toUpperCase()}`;
            document.getElementById('dailyEmailTo').value = emailConfig.to || '';
            document.getElementById('dailyEmailCc').value = emailConfig.cc || '';
            document.getElementById('dailyEmailSubject').value = `PLANO DO DIA - UPE FAZENDINHA${scopeSuffix} (${scope.selectedDate ? formatDateBR(scope.selectedDate) : 'TODAS AS DATAS'})`;
            document.getElementById('dailyEmailBody').value = buildDailyPlanPlainText();
            const notice = document.getElementById('dailyEmailScopeNotice');
            if (notice) {
                notice.className = (scope.isFiltered || scope.isAllDates) ? 'info-box info-box-yellow' : 'info-box info-box-blue';
                notice.textContent = scope.isFiltered
                    ? `ATENÇÃO: o e-mail será enviado somente com os itens que atendem ao filtro atual: ${scope.label}. Para enviar o plano completo de hoje, selecione “Todas as turmas” e a data de hoje.`
                    : scope.isAllDates
                        ? 'ATENÇÃO: nenhuma data está selecionada. O e-mail incluirá atividades de TODAS AS DATAS, em todas as turmas.'
                        : `Escopo do envio: ${scope.label}. O corpo e o assunto identificam esse período.`;
            }

            refreshDailyEmailSummary();
            document.getElementById('dailyEmailModal').classList.add('open');
        }

        function closeDailyEmailModal() {
            document.getElementById('dailyEmailModal').classList.remove('open');
        }

        function saveDailyEmailRecipients() {
            const toRaw = (document.getElementById('dailyEmailTo').value || '').trim();
            const ccRaw = (document.getElementById('dailyEmailCc').value || '').trim();
            if (!validateEmailField(toRaw, 'Para')) return;
            if (!validateEmailField(ccRaw, 'CC')) return;
            emailConfig = { to: toRaw, cc: ccRaw };
            cloudWrite('panel/emailConfig', emailConfig);
            refreshDailyEmailSummary();
            showToast('✅ Destinatários padrão salvos!');
        }

        function openDailyEmailInOutlook() {
            const toVal = document.getElementById('dailyEmailTo').value || '';
            const ccVal = document.getElementById('dailyEmailCc').value || '';
            if (!validateEmailField(toVal, 'Para')) return;
            if (!validateEmailField(ccVal, 'CC')) return;
            const recipients = getDailyPlanRecipients(toVal, ccVal);
            if (!recipients.to.length) {
                showToast('⚠️ Informe ao menos um destinatário no campo Para. Os endereços em CC não substituem o destinatário principal.');
                return;
            }
            // Mailto usa vírgula para múltiplos destinatários e mantém o @ no addr-spec.
            const toPath = recipients.to.map(email => encodeURIComponent(email).replace(/%40/gi, '@')).join(',');
            const ccStr = recipients.cc.join(',');
            const subject = document.getElementById('dailyEmailSubject').value || 'PLANO DO DIA - UPE FAZENDINHA';
            const body = document.getElementById('dailyEmailBody').value || '';

            const params = [];
            if (ccStr) params.push('cc=' + encodeURIComponent(ccStr));
            params.push('subject=' + encodeURIComponent(subject));
            params.push('body=' + encodeURIComponent(body));

            const mailtoUrl = `mailto:${toPath}?${params.join('&')}`;
            if (mailtoUrl.length > 1950) {
                copyDailyEmailText(true);
                showToast('📧 Abrindo Outlook! Texto também copiado caso o Outlook corte mensagens muito longas.');
            }
            // A navegação mailto não deve disparar o aviso de alterações pendentes do HTML.
            // Se nenhum beforeunload acontecer (Outlook já associado), a flag expira sozinha.
            suppressBeforeUnloadUntil = Date.now() + 1500;
            const mailLink = document.createElement('a');
            mailLink.href = mailtoUrl;
            mailLink.style.display = 'none';
            document.body.appendChild(mailLink);
            mailLink.click();
            mailLink.remove();
            window.setTimeout(() => {
                if (Date.now() >= suppressBeforeUnloadUntil) suppressBeforeUnloadUntil = 0;
            }, 1600);
        }

        function buildHtmlEmailFromPlainText(plainText) {
            const safeBody = escapeHTML(plainText || '').replace(/\r?\n/g, '<br>');
            return `<div style="font-family:Segoe UI,Arial,sans-serif; max-width:680px; margin:0 auto; padding:18px; color:#1e293b; line-height:1.5;">${safeBody}</div>`;
        }

        async function sendDailyPlanAutomatic() {
            const toVal = document.getElementById('dailyEmailTo').value || '';
            const ccVal = document.getElementById('dailyEmailCc').value || '';
            const recipients = getDailyPlanRecipients(toVal, ccVal);
            const total = recipients.to.length + recipients.cc.length;

            if (!validateEmailField(toVal, 'Para')) return;
            if (!validateEmailField(ccVal, 'CC')) return;
            if (!total) {
                showToast('⚠️ Cadastre ao menos um e-mail válido em ⚙️ Configurações ou nos campos Para/CC.');
                return;
            }
            if (!recipients.to.length) {
                showToast('⚠️ Informe ao menos um destinatário no campo Para. Os endereços em CC não substituem o destinatário principal.');
                return;
            }
            const subject = document.getElementById('dailyEmailSubject').value || `PLANO DO DIA - UPE FAZENDINHA (${formatDateBR(getTodayISO())})`;
            const bodyText = document.getElementById('dailyEmailBody').value || buildDailyPlanPlainText();
            const generatedText = buildDailyPlanPlainText();
            const bodyHtml = bodyText === generatedText
                ? buildDailyPlanHtmlBody()
                : buildHtmlEmailFromPlainText(bodyText);
            const btn = document.getElementById('btnSendDailyAuto');
            if (btn) btn.disabled = true;

            try {
                await callPowerAutomateWebhook(recipients.to.join(';'), subject, bodyHtml, undefined, recipients.cc.join(';'));
                showToast(`✅ Solicitação de envio encaminhada ao Power Automate (${recipients.to.length} Para, ${recipients.cc.length} CC). A entrega depende da confirmação do fluxo.`);
                closeDailyEmailModal();
            } catch (err) {
                showToast(`⚠️ ${err.message}`);
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        async function copyDailyEmailText(silent = false) {
            const text = document.getElementById('dailyEmailBody')?.value || '';
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(text);
                } else {
                    const ta = document.getElementById('dailyEmailBody');
                    ta.select();
                    document.execCommand('copy');
                }
                if (!silent) showToast('📋 Texto do Plano do Dia copiado!');
            } catch (e) {
                const ta = document.getElementById('dailyEmailBody');
                ta.select();
                document.execCommand('copy');
                if (!silent) showToast('📋 Texto do Plano do Dia copiado!');
            }
        }

        /* ----------------------------------------------------------------------
           14. EXPORTAÇÃO PARA EXCEL (.XLSX COM 3 ABAS)
           ---------------------------------------------------------------------- */
        function exportToExcel() {
            if (typeof XLSX === 'undefined') {
                const days = getDeadlineDays();
                const mainRows = notes.map(n => ({
                    'Data': formatDateBR(n.date), 'Forno / Local': n.furnace || 'Geral', 'Tipo do Forno': n.furnace ? getFurnaceTypeLabel(n.furnace) : '', 'Prazo (dias)': n.deadlineDays || getDeadlineDays(),
                    'Situação': getNoteExportStatus(n),
                    'Dias Decorridos': (n.completed || n.archived) ? (diffDaysISO(n.date, n.completedAt || n.date) ?? 0) : getDeadlineInfo(n).daysElapsed,
                    'Disciplina (Plano do Dia)': n.dailySector || '', 'Turma': n.shift ? getTurmaDisplayLabel(n.shift) : '',
                    'Data Planejada': n.plannedFor ? formatDateBR(n.plannedFor) : '',
                    'Área / Responsável': n.responsible || '', 'Descrição / Demanda': n.text,
                    'Observação de Acompanhamento': n.followUp || '', 'Data Conclusão': n.completedAt ? formatDateBR(n.completedAt) : ''
                }));
                const dailyRows = getActiveDailyNotes().map(n => ({
                    'Disciplina': n.dailySector || 'OPERAÇÃO', 'Data': formatDateBR(n.date),
                    'Data Planejada': formatDateBR(n.plannedFor || n.date), 'Turma': n.shift ? getTurmaDisplayLabel(n.shift) : '',
                    'Forno de Origem': n.furnace || 'Geral', 'Responsável': n.responsible || '',
                    'Demanda do Dia': n.text, 'Observação de Acompanhamento': n.followUp || ''
                }));
                const productionRows = productionItems.map(item => ({
                    'Dia da Semana': item.day, 'Disciplina': item.sector, 'Data': formatDateBR(item.openedDate || item.date), 'Prazo (dias)': item.deadlineDays || getDeadlineDays(),
                    'Data Planejada': formatDateBR(item.plannedDate || item.date), 'Turma': item.shift ? getTurmaDisplayLabel(item.shift) : '',
                    'Forno de Origem': item.sourceFurnace || '', 'Local': item.location || '', 'Status': item.completed || item.archived ? 'CONCLUÍDA / ARQUIVADA' : (item.sourceNoteId && notes.some(n => n.id === item.sourceNoteId && getDeadlineInfo(n).isOverdue) ? 'PROGRAMADA NO KANBAN — VENCIDA' : 'PROGRAMADA NO KANBAN'),
                    'Concluída em': item.completedAt ? formatDateBR(item.completedAt) : '', 'Concluída por': item.completedBy || '',
                    'Responsável': item.responsible || '', 'Demanda': item.text, 'Observação de Acompanhamento': item.followUp || ''
                }));
                const communicationsRows = communicationItems.map(item => ({
                    'Data': formatDateBR(item.date), 'Turma': item.shift ? getTurmaDisplayLabel(item.shift) : '', 'Prazo (dias)': item.deadlineDays || getDeadlineDays(),
                    'Responsável': item.responsible || '', 'Local': item.location || '', 'Comunicação': item.text,
                    'Validade': item.expiresOn ? formatDateBR(item.expiresOn) : '',
                    'Observação de Acompanhamento': item.followUp || ''
                }));
                const summarySlots = ALL_SLOTS.filter(slot => slot.isFurnace || restrictedFurnaces.includes(slot.code) || notes.some(n => n.furnace === slot.code));
                const summaryRows = summarySlots.map(slot => {
                    const slotNotes = notes.filter(n => n.furnace === slot.code);
                    const activeMain = slotNotes.filter(n => !n.archived && !n.completed && !n.inDailyPlan && !n.inProductionPlan && !n.inCommunicationBoard);
                    const activeDaily = slotNotes.filter(n => !n.archived && !n.completed && n.inDailyPlan && !n.inProductionPlan && !n.inCommunicationBoard);
                    const activeKanban = slotNotes.filter(n => !n.archived && !n.completed && n.inProductionPlan && !n.inCommunicationBoard);
                    const activeCommunication = slotNotes.filter(n => !n.archived && !n.completed && n.inCommunicationBoard && !n.inDailyPlan && !n.inProductionPlan);
                    const overdueSlot = [...activeMain, ...activeKanban, ...activeCommunication].filter(n => getDeadlineInfo(n).isOverdue);
                    const archivedSlot = slotNotes.filter(n => n.archived || n.completed);
                    const activeDeadlines = [...new Set([...activeMain, ...activeDaily, ...activeKanban, ...activeCommunication].map(n => getDeadlineLimit(n)).filter(Number.isFinite))].sort((a,b) => a-b);
                    let status = 'Livre';
                    if (overdueSlot.length) status = `ALERTA VENCIDO (+${days}d)`;
                    else if (activeMain.length) status = 'Com Demanda Ativa';
                    else if (activeDaily.length) status = 'No Plano do Dia';
                    else if (activeKanban.length) status = 'Programado no Kanban';
                    else if (activeCommunication.length) status = 'Em Comunicações';
                    if (restrictedFurnaces.includes(slot.code)) status = `ACESSO PROIBIDO • ${status}`;
                    return {
                        'Forno / Local': slot.code, 'Tipo do Forno': getFurnaceTypeLabel(slot.code), 'Prazo (dias)': activeDeadlines.join(' / '), 'Status Atual': status,
                        'Acesso Proibido': restrictedFurnaces.includes(slot.code) ? 'SIM - ACESSO PROIBIDO' : 'Não',
                        'Ativos no Forno': activeMain.length, 'Em Execução (Plano do Dia)': activeDaily.length, 'Programadas no Kanban': activeKanban.length, 'Em Comunicações': activeCommunication.length,
                        [`Vencidos (+${days}d)`]: overdueSlot.length, 'Concluídos / Histórico': archivedSlot.length,
                        'Último estado de acesso': getRestrictedFurnaceState(slot.code) ? (getRestrictedFurnaceState(slot.code).active ? 'INTERDITADO' : 'LIBERADO') : 'Sem registro',
                        'Último motivo de acesso': getRestrictedFurnaceState(slot.code)?.reason || '',
                        'Interditado em': getRestrictedFurnaceState(slot.code)?.blockedAt || '',
                        'Interditado por': getRestrictedFurnaceState(slot.code)?.blockedBy || '',
                        'Liberado em': getRestrictedFurnaceState(slot.code)?.releasedAt || '',
                        'Liberado por': getRestrictedFurnaceState(slot.code)?.releasedBy || '',
                        'Última atualização de acesso': getRestrictedFurnaceState(slot.code)?.updatedAt || '',
                        'Responsável pela última alteração de acesso': getRestrictedFurnaceState(slot.code)?.updatedBy || '',
                        'Resumo das Demandas Ativas': [...activeMain, ...activeDaily, ...activeKanban, ...activeCommunication].map(n => n.text).join(' | ')
                    };
                });
                downloadExcelXmlWorkbook(`UPE_Fazendinha_Gestao_Estrutural_${getTodayISO()}.xml`, [
                    { name: 'Demandas_Fornos', rows: mainRows.length ? mainRows : [{ 'Aviso': 'Sem registros' }] },
                    { name: 'Plano_do_Dia', rows: dailyRows.length ? dailyRows : [{ 'Aviso': 'Sem demandas ativas no Plano do Dia' }] },
                    { name: 'Resumo_Quadro', rows: summaryRows },
                    { name: 'Kanban_Producao', rows: productionRows.length ? productionRows : [{ 'Aviso': 'Sem post-its no Kanban de Produção' }] },
                    { name: 'Comunicacoes', rows: communicationsRows.length ? communicationsRows : [{ 'Aviso': 'Sem comunicações cadastradas' }] },
                    { name: 'Visao_Integrada', rows: exportIntegratedDataRows() },
                    { name: 'Auditoria', rows: auditLog.slice(-1000).map(e => ({ 'Data/Hora': e.at, 'Operador': e.operator, 'Ação': e.action, 'Painel': e.entity, 'ID': e.entityId, 'Descrição': e.description })) },
                    { name: 'Ciencia_Comunicacoes', rows: communicationItems.flatMap(item => {
                        const acknowledged = new Map((item.acknowledgements || []).map(a => [normalizeKey(a.operator), a]));
                        const expected = splitReaderNames(item.requiredReaders || []);
                        return expected.length ? expected.map(name => { const a = acknowledged.get(normalizeKey(name)); return { 'Comunicado': item.text, 'Pessoa esperada': name, 'Status': a ? 'Confirmado' : 'Pendente', 'Operador que confirmou': a?.operator || '', 'Data/Hora': a?.at || '' }; }) : (item.acknowledgements || []).map(a => ({ 'Comunicado': item.text, 'Pessoa esperada': 'Não definida', 'Status': 'Confirmado', 'Operador que confirmou': a.operator, 'Data/Hora': a.at }));
                    }) }
                ]);
                showToast('📄 Excel externo indisponível. Dados exportados em arquivo Excel (.xls) offline com 8 abas.');
                return;
            }

            const days = getDeadlineDays();
            const wb = XLSX.utils.book_new();

            // Aba 1: Demandas_Fornos
            const mainRows = notes.map(n => {
                const dl = getDeadlineInfo(n);
                const situacao = getNoteExportStatus(n);

                return {
                    'Data': formatDateBR(n.date),
                    'Forno / Local': n.furnace || 'Geral',
                    'Tipo do Forno': n.furnace ? getFurnaceTypeLabel(n.furnace) : '',
                    'Prazo (dias)': getDeadlineLimit(n),
                    'Situação': situacao,
                    'Dias Decorridos': (n.completed || n.archived) ? (diffDaysISO(n.date, n.completedAt || n.date) ?? 0) : dl.daysElapsed,
                    'Disciplina (Plano do Dia)': n.dailySector || '',
                    'Turma': n.shift ? getTurmaDisplayLabel(n.shift) : '',
                    'Data Planejada': n.plannedFor ? formatDateBR(n.plannedFor) : '',
                    'Área / Responsável': n.responsible || '',
                    'Descrição / Demanda': n.text,
                    'Observação de Acompanhamento': n.followUp || '',
                    'Data Conclusão': n.completedAt ? formatDateBR(n.completedAt) : ''
                };
            });

            const wsMain = XLSX.utils.json_to_sheet(mainRows.length ? mainRows : [{ 'Aviso': 'Sem registros' }]);
            wsMain['!cols'] = [
                { wch: 12 }, { wch: 14 }, { wch: 28 }, { wch: 12 },
                { wch: 24 }, { wch: 15 }, { wch: 22 }, { wch: 12 },
                { wch: 15 }, { wch: 20 }, { wch: 52 }, { wch: 42 }, { wch: 14 }
            ];
            XLSX.utils.book_append_sheet(wb, wsMain, 'Demandas_Fornos');

            // Aba 2: Plano_do_Dia
            const dailyActive = getActiveDailyNotes();
            const dailyRows = dailyActive.map(n => ({
                'Disciplina': n.dailySector || 'OPERAÇÃO',
                'Data': formatDateBR(n.date),
                'Data Planejada': formatDateBR(n.plannedFor || n.date),
                'Turma': n.shift ? getTurmaDisplayLabel(n.shift) : '',
                'Forno de Origem': n.furnace || 'Geral',
                'Responsável': n.responsible || '',
                'Demanda do Dia': n.text,
                'Observação de Acompanhamento': n.followUp || ''
            }));
            const wsDaily = XLSX.utils.json_to_sheet(dailyRows.length ? dailyRows : [{ 'Aviso': 'Sem demandas ativas no Plano do Dia' }]);
            wsDaily['!cols'] = [{ wch: 15 }, { wch: 12 }, { wch: 15 }, { wch: 12 }, { wch: 16 }, { wch: 20 }, { wch: 55 }, { wch: 42 }];
            XLSX.utils.book_append_sheet(wb, wsDaily, 'Plano_do_Dia');

            // Aba 3: Kanban de Produção
            const productionRows = productionItems.map(item => ({
                'Dia da Semana': item.day,
                'Disciplina': item.sector,
                'Forno de Origem': item.sourceFurnace || '',
                'Status': item.completed || item.archived ? 'CONCLUÍDA / ARQUIVADA' : (item.sourceNoteId && notes.some(n => n.id === item.sourceNoteId && getDeadlineInfo(n).isOverdue) ? 'PROGRAMADA NO KANBAN — VENCIDA' : 'PROGRAMADA NO KANBAN'),
                'Concluída em': item.completedAt ? formatDateBR(item.completedAt) : '',
                'Concluída por': item.completedBy || '',
                'Prazo (dias)': item.deadlineDays || getDeadlineDays(),
                'Data': formatDateBR(item.date),
                'Data Planejada': formatDateBR(item.plannedDate || item.date),
                'Turma': item.shift ? getTurmaDisplayLabel(item.shift) : '',
                'Responsável': item.responsible || '',
                'Demanda': item.text,
                'Observação de Acompanhamento': item.followUp || ''
            }));
            const wsProduction = XLSX.utils.json_to_sheet(productionRows.length ? productionRows : [{ 'Aviso': 'Sem post-its no Kanban de Produção' }]);
            wsProduction['!cols'] = [{ wch: 17 }, { wch: 16 }, { wch: 12 }, { wch: 15 }, { wch: 12 }, { wch: 22 }, { wch: 60 }, { wch: 42 }];
            XLSX.utils.book_append_sheet(wb, wsProduction, 'Kanban_Producao');

            // Aba 4: Comunicações
            const communicationsRows = communicationItems.map(item => ({
                'Data': formatDateBR(item.date), 'Turma': item.shift ? getTurmaDisplayLabel(item.shift) : '', 'Prazo (dias)': item.deadlineDays || getDeadlineDays(),
                'Responsável': item.responsible || '', 'Comunicação': item.text,
                'Validade': item.expiresOn ? formatDateBR(item.expiresOn) : '',
                'Observação de Acompanhamento': item.followUp || ''
            }));
            const wsCommunications = XLSX.utils.json_to_sheet(communicationsRows.length ? communicationsRows : [{ 'Aviso': 'Sem comunicações cadastradas' }]);
            wsCommunications['!cols'] = [{ wch: 12 }, { wch: 12 }, { wch: 24 }, { wch: 60 }, { wch: 14 }, { wch: 42 }];
            XLSX.utils.book_append_sheet(wb, wsCommunications, 'Comunicacoes');

            // Aba 5: Resumo_Quadro
            const summarySlots = ALL_SLOTS.filter(slot =>
                slot.isFurnace ||
                restrictedFurnaces.includes(slot.code) ||
                notes.some(n => n.furnace === slot.code)
            );

            const summaryRows = summarySlots.map(slot => {
                const slotNotes = notes.filter(n => n.furnace === slot.code);
                const activeMain = slotNotes.filter(n => !n.archived && !n.completed && !n.inDailyPlan && !n.inProductionPlan && !n.inCommunicationBoard);
                const activeDaily = slotNotes.filter(n => !n.archived && !n.completed && n.inDailyPlan && !n.inProductionPlan && !n.inCommunicationBoard);
                const activeKanban = slotNotes.filter(n => !n.archived && !n.completed && n.inProductionPlan && !n.inCommunicationBoard);
                const activeCommunication = slotNotes.filter(n => !n.archived && !n.completed && n.inCommunicationBoard && !n.inDailyPlan && !n.inProductionPlan);
                const overdueSlot = [...activeMain, ...activeKanban, ...activeCommunication].filter(n => getDeadlineInfo(n).isOverdue);
                const archivedSlot = slotNotes.filter(n => n.archived || n.completed);
                const activeDeadlines = [...new Set([...activeMain, ...activeDaily, ...activeKanban, ...activeCommunication].map(n => getDeadlineLimit(n)).filter(Number.isFinite))].sort((a,b) => a-b);

                let status = 'Livre';
                if (overdueSlot.length) status = `ALERTA VENCIDO (+${days}d)`;
                else if (activeMain.length) status = 'Com Demanda Ativa';
                else if (activeDaily.length) status = 'No Plano do Dia';
                else if (activeKanban.length) status = 'Programado no Kanban';
                else if (activeCommunication.length) status = 'Em Comunicações';
                if (restrictedFurnaces.includes(slot.code)) status = `ACESSO PROIBIDO • ${status}`;

                return {
                    'Forno / Local': slot.code,
                    'Tipo do Forno': getFurnaceTypeLabel(slot.code),
                    'Prazo (dias)': activeDeadlines.join(' / '),
                    'Status Atual': status,
                    'Acesso Proibido': restrictedFurnaces.includes(slot.code) ? 'SIM - ACESSO PROIBIDO' : 'Não',
                    'Ativos no Forno': activeMain.length,
                    'Em Execução (Plano do Dia)': activeDaily.length,
                    'Programadas no Kanban': activeKanban.length,
                    'Em Comunicações': activeCommunication.length,
                    [`Vencidos (+${days}d)`]: overdueSlot.length,
                    'Concluídos / Histórico': archivedSlot.length,
                    'Último estado de acesso': getRestrictedFurnaceState(slot.code) ? (getRestrictedFurnaceState(slot.code).active ? 'INTERDITADO' : 'LIBERADO') : 'Sem registro',
                    'Último motivo de acesso': getRestrictedFurnaceState(slot.code)?.reason || '',
                    'Interditado em': getRestrictedFurnaceState(slot.code)?.blockedAt || '',
                    'Interditado por': getRestrictedFurnaceState(slot.code)?.blockedBy || '',
                    'Liberado em': getRestrictedFurnaceState(slot.code)?.releasedAt || '',
                    'Liberado por': getRestrictedFurnaceState(slot.code)?.releasedBy || '',
                    'Última atualização de acesso': getRestrictedFurnaceState(slot.code)?.updatedAt || '',
                    'Responsável pela última alteração de acesso': getRestrictedFurnaceState(slot.code)?.updatedBy || '',
                    'Resumo das Demandas Ativas': [...activeMain, ...activeDaily, ...activeKanban, ...activeCommunication].map(n => n.text).join(' | ')
                };
            });

            const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
            wsSummary['!cols'] = [
                { wch: 14 }, { wch: 28 }, { wch: 18 }, { wch: 24 },
                { wch: 16 }, { wch: 25 }, { wch: 16 }, { wch: 22 },
                { wch: 60 }, { wch: 18 }, { wch: 18 }, { wch: 18 },
                { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 18 },
                { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 60 }
            ];
            XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo_Quadro');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportIntegratedDataRows()), 'Visao_Integrada');
            const auditRowsMain = auditLog.slice(-1000).map(e => ({ 'Data/Hora': e.at, 'Operador': e.operator, 'Ação': e.action, 'Painel': e.entity, 'ID': e.entityId, 'Descrição': e.description }));
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(auditRowsMain.length ? auditRowsMain : [{ 'Aviso': 'Sem eventos de auditoria' }]), 'Auditoria');
            const ackRowsMain = communicationItems.flatMap(item => {
                const acknowledged = new Map((item.acknowledgements || []).map(a => [normalizeKey(a.operator), a]));
                const expected = splitReaderNames(item.requiredReaders || []);
                if (expected.length) return expected.map(name => { const a = acknowledged.get(normalizeKey(name)); return { 'Comunicado': item.text, 'Pessoa esperada': name, 'Status': a ? 'Confirmado' : 'Pendente', 'Operador que confirmou': a?.operator || '', 'Data/Hora': a?.at || '' }; });
                return (item.acknowledgements || []).map(a => ({ 'Comunicado': item.text, 'Pessoa esperada': 'Não definida', 'Status': 'Confirmado', 'Operador que confirmou': a.operator, 'Data/Hora': a.at }));
            });
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ackRowsMain.length ? ackRowsMain : [{ 'Aviso': 'Sem confirmações de ciência' }]), 'Ciencia_Comunicacoes');

            const filename = `UPE_Fazendinha_Gestao_Estrutural_${getTodayISO()}.xlsx`;
            XLSX.writeFile(wb, filename);
            showToast(`📊 Planilha ${filename} exportada com 8 abas!`);
        }

        function exportFilteredHistoryToExcel() {
            const list = getFilteredHistoryNotes();
            if (!list.length) {
                showToast('Nenhum registro no filtro atual para exportar.');
                return;
            }
            const rows = list.map(n => ({
                'Data': formatDateBR(n.date),
                'Forno': n.furnace || 'Geral',
                'Prazo (dias)': n.deadlineDays || getDeadlineDays(),
                'Situação': getNoteExportStatus(n),
                'Disciplina': n.dailySector || '',
                'Turma': n.shift ? getTurmaDisplayLabel(n.shift) : '',
                'Responsável': n.responsible || '',
                'Descrição': n.text,
                'Observação de Acompanhamento': n.followUp || '',
                'Data Conclusão': n.completedAt ? formatDateBR(n.completedAt) : ''
            }));

            const filename = `UPE_Fazendinha_Historico_Filtrado_${getTodayISO()}`;
            if (typeof XLSX === 'undefined') {
                downloadExcelXmlWorkbook(`${filename}.xml`, [{ name: 'Historico_Filtrado', rows }]);
                showToast(`📄 Histórico exportado em arquivo Excel (.xls) offline (${list.length} registros).`);
                return;
            }

            const wb = XLSX.utils.book_new();
            const ws = XLSX.utils.json_to_sheet(rows);
            ws['!cols'] = [{ wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 22 }, { wch: 16 }, { wch: 12 }, { wch: 20 }, { wch: 52 }, { wch: 42 }, { wch: 14 }];
            XLSX.utils.book_append_sheet(wb, ws, 'Historico_Filtrado');
            XLSX.writeFile(wb, `${filename}.xlsx`);
            showToast(`📊 Histórico filtrado exportado (${list.length} registros)!`);
        }

        /* ----------------------------------------------------------------------
           15. MODO TV / TELA CHEIA E ATALHOS
           ---------------------------------------------------------------------- */
        function toggleTVMode() {
            const isTV = document.body.classList.toggle('tv-mode');
            if (isTV) {
                if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
                    enteredFullscreenViaTV = true;
                    document.documentElement.requestFullscreen().catch(() => {
                        enteredFullscreenViaTV = false;
                    });
                }
            } else {
                enteredFullscreenViaTV = false;
                if (document.fullscreenElement && document.exitFullscreen) {
                    document.exitFullscreen().catch(() => {});
                }
            }
        }

        document.addEventListener('fullscreenchange', () => {
            if (!document.fullscreenElement && enteredFullscreenViaTV) {
                enteredFullscreenViaTV = false;
                document.body.classList.remove('tv-mode');
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const openModals = [...document.querySelectorAll('.modal-backdrop.open')]
                .map((element, domIndex) => {
                    const zValue = Number.parseInt(window.getComputedStyle(element).zIndex, 10);
                    return { element, domIndex, zIndex: Number.isFinite(zValue) ? zValue : 0 };
                })
                .sort((a, b) => a.zIndex - b.zIndex || a.domIndex - b.domIndex);
            const topModal = openModals.length ? openModals[openModals.length - 1].element : null;
            if (topModal) {
                e.preventDefault();
                switch (topModal.id) {
                    case 'passwordConfirmModal': closePasswordConfirmModal(); break;
                    case 'extraNoteModal': closeExtraNoteModal(); break;
                    case 'noteModal': closeNoteModal(); break;
                    case 'tableModal': closeTableModal(); break;
                    case 'settingsModal': closeSettingsModal(); break;
                    case 'dailyEmailModal': closeDailyEmailModal(); break;
                    case 'dashboardModal': closeDashboardModal(); break;
                    default: topModal.classList.remove('open');
                }
                return;
            }
            if (document.body.classList.contains('tv-mode')) {
                e.preventDefault();
                toggleTVMode();
            }
        });

        // Sem aviso de "alterações não salvas" ao fechar: cada alteração já
        // foi salva no Firebase na hora em que foi feita.

        /* ----------------------------------------------------------------------
           16. GOVERNANÇA, BACKUPS, AUDITORIA, PACOTES DE DADOS E VISÃO INTEGRADA
           ---------------------------------------------------------------------- */
        function safeClone(value) {
            return JSON.parse(JSON.stringify(value ?? null));
        }

        function getCurrentOperator() {
            return String(governanceSettings.currentOperator || '').trim() || 'Operador não identificado';
        }

        function persistGovernanceState(markUnsaved = true) {
            // Operador: só neste navegador (identificação de quem está usando).
            try { localStorage.setItem(GOVERNANCE_STORAGE_KEY, JSON.stringify({ currentOperator: governanceSettings.currentOperator || '' })); } catch (e) {}
            // Turma padrão: compartilhada com a equipe (panel/settings).
            cloudWrite('panel/settings', {
                deadlineDays: getDeadlineDays(),
                dischargeAlert: dischargeCellAlertEnabled,
                areas: (automationConfig && automationConfig.areas) || [],
                defaultShift: governanceSettings.defaultShift || 'TURMA A',
                updatedAt: new Date().toISOString(),
                updatedBy: getCurrentOperator()
            });
            return true;
        }

        function appendAuditEvent(action, entity, entityId, description, extra = {}) {
            const event = {
                id: generateId(),
                at: new Date().toISOString(),
                operator: String(extra?.operator || getCurrentOperator()),
                deviceId: currentDeviceId || 'device-local',
                action: String(action || 'ALTERAÇÃO').slice(0,80),
                entity: String(entity || 'Painel').slice(0,80),
                entityId: String(entityId || '').slice(0,120),
                description: String(description || '').slice(0,600),
                details: extra && typeof extra === 'object' ? extra : {}
            };
            auditLog.push(event);
            if (auditLog.length > 2500) auditLog = auditLog.slice(-2500);
            if (window.FB) window.FB.push('panel/audit', event).catch(() => {});
            return event;
        }

        function businessRecordSignature(item) {
            const copy = { ...item };
            delete copy.updatedAtISO; delete copy.updatedAt; delete copy.updatedBy;
            return JSON.stringify(copy);
        }

        function classifyRecordChange(before, after, board) {
            if (board === 'Quadro Principal / Plano do Dia') {
                if (!before.inDailyPlan && after.inDailyPlan) return ['TRANSFERÊNCIA', `Transferida do forno ${before.furnace || '—'} para o Plano do Dia (${after.dailySector || '—'}).`];
                if (!before.inProductionPlan && after.inProductionPlan) return ['TRANSFERÊNCIA', `Demanda do ${after.furnace || 'forno não informado'} vinculada ao Kanban de Produção (${after.productionItemId || 'item vinculado'}).`];
                if (before.inProductionPlan && !after.inProductionPlan && !(after.completed || after.archived)) return ['RETORNO DO KANBAN', `Demanda retornou do Kanban para ${after.inDailyPlan ? 'Plano do Dia' : (after.furnace || 'Quadro Principal')}.`];
                if (before.inDailyPlan && !after.inDailyPlan) return ['TRANSFERÊNCIA', `Retornada ao Quadro Principal no ${after.furnace || 'forno não informado'}.`];
                if (!(before.completed || before.archived) && (after.completed || after.archived)) return ['CONCLUSÃO', 'Atividade concluída e arquivada no Histórico.'];
                if (before.inDailyPlan && after.inDailyPlan && ((before.plannedFor || before.date) !== (after.plannedFor || after.date) || before.shift !== after.shift)) return ['REPLANEJAMENTO', `Nova data: ${after.plannedFor || after.date}; turma: ${after.shift ? getTurmaDisplayLabel(after.shift) : 'não informada'}.`];
                return ['EDIÇÃO', 'Dados da atividade atualizados.'];
            }
            if (board === 'Kanban de Produção' && (before.day !== after.day || before.sector !== after.sector || before.plannedDate !== after.plannedDate)) return ['REPLANEJAMENTO', `Movida para ${after.day || ''} / ${after.sector || ''} / ${after.plannedDate || ''}.`];
            return ['EDIÇÃO', 'Dados do post-it atualizados.'];
        }

        function auditArrayDiff(beforeList, afterList, board) {
            const before = new Map((beforeList || []).map(item => [item.id, item]));
            const after = new Map((afterList || []).map(item => [item.id, item]));
            for (const [id, item] of after) {
                const old = before.get(id);
                if (!old) {
                    appendAuditEvent('CRIAÇÃO', board, id, `Novo registro: ${(item.text || '').slice(0,140)}`);
                } else if (businessRecordSignature(old) !== businessRecordSignature(item)) {
                    const [action, description] = classifyRecordChange(old, item, board);
                    appendAuditEvent(action, board, id, `${description} ${String(item.text || '').slice(0,100)}`);
                }
            }
            for (const [id, item] of before) {
                if (!after.has(id)) appendAuditEvent('EXCLUSÃO', board, id, `Registro removido: ${String(item.text || '').slice(0,140)}`);
            }
        }

        function stampUpdatedRecords(beforeList, proposedList, board) {
            const before = new Map((beforeList || []).map(item => [item.id, item]));
            const now = new Date().toISOString();
            const operator = getCurrentOperator();
            return (proposedList || []).map(raw => {
                const item = { ...raw };
                const previous = before.get(item.id);
                if (!previous) {
                    item.createdAtISO = item.createdAtISO || now;
                    item.updatedAtISO = now;
                    item.createdBy = item.createdBy || operator;
                    item.updatedBy = operator;
                    item.version = 1;
                } else if (businessRecordSignature(previous) !== businessRecordSignature(item)) {
                    item.createdAtISO = previous.createdAtISO || item.createdAtISO || now;
                    item.createdBy = previous.createdBy || item.createdBy || operator;
                    item.updatedAtISO = now;
                    item.updatedBy = operator;
                    item.version = (previous.version || 0) + 1;
                } else {
                    item.createdAtISO = previous.createdAtISO || item.createdAtISO || now;
                    item.createdBy = previous.createdBy || item.createdBy || operator;
                    item.updatedAtISO = previous.updatedAtISO || item.updatedAtISO || now;
                    item.updatedBy = previous.updatedBy || item.updatedBy || operator;
                    item.version = previous.version || item.version || 1;
                }
                if (board === 'notes') {
                    // Maintain native schema semantics; the business date and audit timestamp stay separate.
                    item.updatedAtISO = item.updatedAtISO || now;
                }
                return item;
            });
        }

        function loadGovernanceState() {
            let localGovernance = null;
            try { localGovernance = JSON.parse(localStorage.getItem(GOVERNANCE_STORAGE_KEY) || 'null'); } catch (e) {}
            const cloud = window.__cloud || {};
            governanceSettings = {
                currentOperator: String(localGovernance?.currentOperator || '').slice(0,100),
                defaultShift: normalizeTurma(cloud.settings?.defaultShift || localGovernance?.defaultShift, 'TURMA A')
            };
            if (Array.isArray(cloud.audit)) auditLog = cloud.audit.filter(e => e && e.id && e.at).slice(-2500);
            try {
                currentDeviceId = localStorage.getItem(DEVICE_STORAGE_KEY) || '';
                if (!currentDeviceId) {
                    currentDeviceId = 'upe-' + generateId();
                    localStorage.setItem(DEVICE_STORAGE_KEY, currentDeviceId);
                }
            } catch (e) { currentDeviceId = 'device-local-' + Math.random().toString(36).slice(2,8); }
            auditBaseline = { notes: safeClone(notes || []), productionItems: safeClone(productionItems || []), communicationItems: safeClone(communicationItems || []) };
        }
        const _saveNotesWithGovernance = saveNotes;
        saveNotes = function(updatedList, markUnsaved = true) {
            const before = safeClone(notes || []);
            const proposed = stampUpdatedRecords(before, normalizeNotesList(updatedList), 'notes');
            const result = _saveNotesWithGovernance(proposed, markUnsaved);
            auditArrayDiff(before, notes, 'Quadro Principal / Plano do Dia');
            auditBaseline.notes = safeClone(notes);
            scheduleAutomaticBackup('Alteração nas demandas dos fornos / Plano do Dia');
            return result;
        };

        const _saveExtraBoardsWithGovernance = saveExtraBoards;
        saveExtraBoards = function(markUnsaved = true) {
            const beforeProduction = safeClone(auditBaseline.productionItems || []);
            const beforeCommunications = safeClone(auditBaseline.communicationItems || []);
            productionItems = stampUpdatedRecords(beforeProduction, normalizeExtraItemList(productionItems, 'production'), 'production');
            communicationItems = stampUpdatedRecords(beforeCommunications, normalizeExtraItemList(communicationItems, 'communications'), 'communications');
            const result = _saveExtraBoardsWithGovernance(markUnsaved);
            auditArrayDiff(beforeProduction, productionItems, 'Kanban de Produção');
            auditArrayDiff(beforeCommunications, communicationItems, 'Comunicações');
            auditBaseline.productionItems = safeClone(productionItems);
            auditBaseline.communicationItems = safeClone(communicationItems);
            scheduleAutomaticBackup('Alteração nos painéis adicionais');
            return result;
        };

        const _persistCrossPanelTransferWithGovernance = persistCrossPanelTransfer;
        persistCrossPanelTransfer = function(nextNotes, nextProduction, nextCommunications) {
            const beforeNotes = safeClone(notes || []);
            const beforeProduction = safeClone(productionItems || []);
            const beforeCommunications = safeClone(communicationItems || []);
            const stampedNotes = stampUpdatedRecords(beforeNotes, normalizeNotesList(nextNotes), 'notes');
            const stampedProduction = stampUpdatedRecords(beforeProduction, normalizeExtraItemList(nextProduction, 'production'), 'production');
            const stampedCommunications = stampUpdatedRecords(beforeCommunications, normalizeExtraItemList(nextCommunications, 'communications'), 'communications');
            const ok = _persistCrossPanelTransferWithGovernance(stampedNotes, stampedProduction, stampedCommunications);
            if (ok) {
                auditArrayDiff(beforeNotes, notes, 'Quadro Principal / Plano do Dia');
                auditArrayDiff(beforeProduction, productionItems, 'Kanban de Produção');
                auditArrayDiff(beforeCommunications, communicationItems, 'Comunicações');
                auditBaseline = { notes: safeClone(notes), productionItems: safeClone(productionItems), communicationItems: safeClone(communicationItems) };
                scheduleAutomaticBackup('Transferência entre painéis');
            }
            return ok;
        };

        function getFullDataSnapshot() {
            return {
                packageType: 'UPE_FAZENDINHA_DATA', schemaVersion: 5,
                exportedAt: new Date().toISOString(), deviceId: currentDeviceId,
                notes: safeClone(notes || []), productionItems: safeClone(productionItems || []),
                communicationItems: safeClone(communicationItems || []), dischargeSchedule: safeClone(dischargeSchedule || { version:1, updatedAt:'', months:{} }), dischargeCellAlertEnabled: Boolean(dischargeCellAlertEnabled), restrictedFurnaces: safeClone(restrictedFurnaces || []),
                restrictedFurnaceStates: safeClone(restrictedFurnaceStates || {}),
                furnaceTypes: safeClone(furnaceTypes || {}),
                emailConfig: safeClone(emailConfig || {to:'',cc:''}),
                automationConfig: { ...(automationConfig || {}), webhookUrl: '' },
                governanceSettings: safeClone(governanceSettings), auditLog: safeClone(auditLog.slice(-2500))
            };
        }


        function checksumSnapshot(snapshot) {
            const text = JSON.stringify(snapshot);
            let hash = 2166136261;
            for (let i = 0; i < text.length; i++) {
                hash ^= text.charCodeAt(i);
                hash = Math.imul(hash, 16777619);
            }
            return (hash >>> 0).toString(16).padStart(8, '0');
        }

        function validateDataSnapshot(snapshot) {
            if (!snapshot || typeof snapshot !== 'object') throw new Error('Cópia de segurança inválida.');
            for (const key of ['notes', 'productionItems', 'communicationItems']) {
                if (!Array.isArray(snapshot[key])) throw new Error(`A cópia está incompleta: ${key}.`);
                const ids = snapshot[key].map(x => x && x.id).filter(Boolean);
                if (new Set(ids).size !== ids.length) throw new Error(`A cópia contém identificadores repetidos em ${key}.`);
            }
            return true;
        }

        async function pruneBackupSnapshots() {
            // Backups em IndexedDB removidos: o Firebase já guarda cada alteração.
            return 0;
        }

        async function saveSnapshotToIndexedDB(reason, options = {}) {
            // Backups em IndexedDB removidos: o Firebase já guarda cada alteração.
            // O pacote JSON (exportar/importar) continua disponível sob demanda.
            return { id: 'firebase', reason: reason || '', createdAt: new Date().toISOString() };
        }

        async function getBackupSnapshots() {
            // Backups em IndexedDB removidos: o Firebase já guarda cada alteração.
            return [];
        }

        function scheduleAutomaticBackup(reason) {
            // Não há mais backup automático em arquivo/IndexedDB: cada alteração
            // já é salva no Firebase na hora.
        }

        function downloadJsonFile(filename, data) {
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = filename;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
        }

        async function createManualBackup() {
            const pack = getFullDataSnapshot();
            appendAuditEvent('BACKUP MANUAL (JSON)', 'Sistema', '', `Pacote JSON exportado (${pack.notes.length} demandas, ${pack.productionItems.length} itens de produção, ${pack.communicationItems.length} comunicações).`);
            downloadJsonFile(`UPE_Fazendinha_Backup_${getTodayISO()}_${Date.now()}.json`, getFullDataSnapshot());
            renderGovernanceModal();
            showToast('📌 Pacote JSON exportado. Os dados já ficam salvos no Firebase a cada alteração.');
        }

        function exportDataPackage() {
            const pack = getFullDataSnapshot();
            downloadJsonFile(`UPE_Fazendinha_Pacote_Dados_${getTodayISO()}.json`, pack);
            showToast('📤 Pacote de dados exportado para transporte/mesclagem.');
        }

        function getRecordFreshness(item) {
            return Date.parse(item?.updatedAtISO || item?.updatedAt || item?.createdAtISO || item?.createdAt || item?.date || '') || 0;
        }

        function mergeRecordsById(localRecords, importedRecords, label, conflicts) {
            const map = new Map((Array.isArray(localRecords) ? localRecords : []).map(item => [item.id, item]));
            for (const imported of (Array.isArray(importedRecords) ? importedRecords : [])) {
                if (!imported || !imported.id) continue;
                const local = map.get(imported.id);
                if (!local) { map.set(imported.id, imported); continue; }
                const localSig = businessRecordSignature(local);
                const importedSig = businessRecordSignature(imported);
                if (localSig === importedSig) continue;
                const localTime = getRecordFreshness(local);
                const importedTime = getRecordFreshness(imported);
                if (importedTime > localTime) map.set(imported.id, imported);
                else if (importedTime === localTime) conflicts.push({ board: label, id: imported.id, local, imported });
            }
            return [...map.values()];
        }

        async function importDataPackageFromInput(event) {
            const file = event.target.files?.[0];
            if (!file) return;
            try {
                if (file.size > 15 * 1024 * 1024) throw new Error('O pacote excede 15 MB. Divida ou compacte a origem antes de importar.');
                const parsed = JSON.parse(await file.text());
                if (!parsed || parsed.packageType !== 'UPE_FAZENDINHA_DATA' || !Array.isArray(parsed.notes) || !Array.isArray(parsed.productionItems) || !Array.isArray(parsed.communicationItems)) {
                    throw new Error('Arquivo inválido. Selecione um pacote JSON exportado por este painel.');
                }
                if (!confirm('A importação vai combinar os registros por ID. Versões mais recentes substituem as antigas. Itens locais sem correspondência serão mantidos. Deseja continuar?')) return;
                const conflicts = [];
                const mergedNotes = mergeRecordsById(notes, parsed.notes, 'Quadro Principal / Plano do Dia', conflicts);
                const mergedProduction = mergeRecordsById(productionItems, parsed.productionItems, 'Kanban de Produção', conflicts);
                const mergedCommunications = mergeRecordsById(communicationItems, parsed.communicationItems, 'Comunicações', conflicts);
                const mergedAudit = new Map(auditLog.map(e => [e.id, e]));
                (Array.isArray(parsed.auditLog) ? parsed.auditLog : []).forEach(e => { if (e?.id) mergedAudit.set(e.id, e); });
                const allAudit = [...mergedAudit.values()];
                const tombstones = allAudit.filter(e => e.action === 'EXCLUSÃO' && e.entityId && e.at);
                const isDeletedByTombstone = (item, boardName) => tombstones.some(t => {
                    if (t.entity !== boardName || t.entityId !== item.id) return false;
                    return (Date.parse(t.at) || 0) >= getRecordFreshness(item);
                });
                const liveNotes = mergedNotes.filter(item => !isDeletedByTombstone(item, 'Quadro Principal / Plano do Dia'));
                const liveProduction = mergedProduction.filter(item => !isDeletedByTombstone(item, 'Kanban de Produção'));
                const liveCommunications = mergedCommunications.filter(item => !isDeletedByTombstone(item, 'Comunicações'));
                notes = normalizeNotesList(liveNotes);
                productionItems = normalizeExtraItemList(liveProduction, 'production');
                communicationItems = normalizeExtraItemList(liveCommunications, 'communications');
                restrictedFurnaceStates = mergeRestrictedStateMaps(restrictedFurnaceStates, parsed.restrictedFurnaceStates || sanitizeRestrictedStateMap(parsed.restrictedFurnaces || [], parsed.exportedAt || '1970-01-01T00:00:00.000Z'));
                syncRestrictedFurnaceList();
                furnaceTypes = mergeFurnaceTypeMaps(furnaceTypes, parsed.furnaceTypes || {});
                dischargeSchedule = mergeDischargeSchedules(dischargeSchedule, parsed.dischargeSchedule || {});
                if (typeof parsed.dischargeCellAlertEnabled === 'boolean') dischargeCellAlertEnabled = parsed.dischargeCellAlertEnabled;
                auditLog = [...mergedAudit.values()].sort((a,b) => String(a.at).localeCompare(String(b.at))).slice(-2500);
                appendAuditEvent('IMPORTAÇÃO / MESCLAGEM', 'Sistema', '', `Pacote de ${parsed.exportedAt || 'data não informada'} mesclado. Conflitos de mesmo horário: ${conflicts.length}.`);
                lastImportConflicts = conflicts;
                cloudWrite('panel/notes', cloudMap(notes));
                cloudWrite('panel/boards', { production: cloudMap(productionItems), communications: cloudMap(communicationItems) });
                cloudWrite('panel/restrictions', restrictedFurnaceStates);
                cloudWrite('panel/furnaceTypes', furnaceTypes);
                cloudWrite('panel/discharge', dischargeSchedule);
                cloudWrite('panel/settings', {
                    deadlineDays: getDeadlineDays(),
                    dischargeAlert: dischargeCellAlertEnabled,
                    areas: (automationConfig && automationConfig.areas) || [],
                    defaultShift: governanceSettings.defaultShift || 'TURMA A',
                    updatedAt: new Date().toISOString(),
                    updatedBy: getCurrentOperator()
                });
                auditBaseline = { notes: safeClone(notes), productionItems: safeClone(productionItems), communicationItems: safeClone(communicationItems) };
                renderBoard(); renderExtraBoards();
                if (document.getElementById('dashboardModal')?.classList.contains('open')) renderDashboard();
                document.getElementById('governanceImportResult').textContent = conflicts.length
                    ? `Importação concluída com ${conflicts.length} conflito(s) em horário igual. Foi mantida a versão local nesses casos; consulte a auditoria e compare os pacotes.`
                    : 'Importação concluída. Registros novos e versões mais recentes foram combinados.';
                showToast('✅ Pacote importado e combinado. Os dados já estão salvos no Firebase.');
                renderGovernanceModal();
            } catch (error) {
                document.getElementById('governanceImportResult').textContent = `Falha na importação: ${error.message}`;
                showToast(`❌ ${error.message}`);
            } finally {
                event.target.value = '';
            }
        }


        async function renderGovernanceModal() {
            const op = document.getElementById('governanceOperatorField');
            const shift = document.getElementById('governanceDefaultShiftField');
            if (op) op.value = governanceSettings.currentOperator || '';
            if (shift) shift.value = governanceSettings.defaultShift || 'TURMA A';
            const dev = document.getElementById('govDeviceStatus'); if (dev) dev.textContent = currentDeviceId || 'Não identificado';
            const count = document.getElementById('govDataCount');
            if (count) count.textContent = `${getActiveMainNotes().length + getActiveDailyNotes().length + getActiveKanbanLinkedNotes().length + getActiveCommunicationLinkedNotes().length + productionItems.filter(item => !item.sourceNoteId && !item.completed && !item.archived).length + communicationItems.length} ativos • ${notes.filter(n => n.completed || n.archived).length} arquivados`;
            const local = document.getElementById('govLocalSaveStatus');
            if (local) local.textContent = window.__cloudUpdatedAt ? new Date(window.__cloudUpdatedAt).toLocaleString('pt-BR') : 'Aguardando conexão';
            const divergenceStatus = document.getElementById('govFileLocalStatus');
            if (divergenceStatus) divergenceStatus.textContent = 'Sincronizado com o Firebase (tempo real)';
            const statusBanner = document.getElementById('governanceStatusBanner');
            if (statusBanner) statusBanner.textContent = 'Os dados ficam no Firebase e aparecem para toda a equipe em tempo real. Não é preciso salvar arquivo.';
            const backupStatus = document.getElementById('govBackupStatus');
            if (backupStatus) backupStatus.textContent = 'Firebase — salvo a cada alteração';
            const list = document.getElementById('governanceBackupList');
            if (list) list.innerHTML = '<div class="governance-muted">Os dados são salvos no Firebase a cada alteração. Use "Exportar pacote JSON" para guardar uma cópia em local corporativo autorizado.</div>';
            const audit = document.getElementById('governanceAuditList');
            if (audit) {
                const rows = auditLog.slice(-70).reverse();
                audit.innerHTML = rows.length ? rows.map(e => `<div class="governance-row"><div class="governance-row-main"><strong>${escapeHTML(e.action)} • ${escapeHTML(e.entity)}</strong><span>${escapeHTML(e.operator)} • ${escapeHTML(new Date(e.at).toLocaleString('pt-BR'))}</span><span>${escapeHTML(e.description)}</span></div></div>`).join('') : '<div class="governance-muted">As alterações passarão a aparecer aqui a partir desta versão. Eventos antigos sem trilha não podem ser reconstruídos.</div>';
            }
        }

        function openGovernanceModal() {
            renderGovernanceModal();
            document.getElementById('governanceModal').classList.add('open');
        }
        function closeGovernanceModal() { document.getElementById('governanceModal').classList.remove('open'); }

        function saveGovernanceProfile() {
            const name = document.getElementById('governanceOperatorField').value.trim();
            const shift = document.getElementById('governanceDefaultShiftField').value;
            if (!name) { showToast('Informe seu nome ou identificação de equipe.'); return; }
            governanceSettings = { currentOperator: name.slice(0,100), defaultShift: normalizeTurma(shift, 'TURMA A') };
            persistGovernanceState(true);
            appendAuditEvent('IDENTIFICAÇÃO ATUALIZADA', 'Sistema', '', `Identificação operacional definida como ${name}; turma padrão ${getTurmaDisplayLabel(governanceSettings.defaultShift)}.`);
            scheduleAutomaticBackup('Atualização da identificação operacional');
            showToast('✅ Identificação operacional salva.');
            renderGovernanceModal();
        }

        function exportAuditLog() {
            downloadJsonFile(`UPE_Fazendinha_Auditoria_${getTodayISO()}.json`, { exportedAt:new Date().toISOString(), deviceId:currentDeviceId, auditLog });
            showToast('📜 Trilha de auditoria exportada.');
        }

        function getIntegratedDashboardMetrics() {
            const main = getActiveMainNotes();
            const daily = getActiveDailyNotes();
            const prod = (productionItems || []).filter(item => !item.completed && !item.archived);
            const comm = (communicationItems || []).filter(item => !item.archived);
            const today = getTodayISO();
            const expiredCommunications = comm.filter(item => item.expiresOn && item.expiresOn < today).length;
            const dailyAllToday = notes.filter(n => n.inDailyPlan && (n.plannedFor || n.date) === today);
            const dailyCompletedToday = dailyAllToday.filter(n => n.completed || n.archived).length;
            const dailyPendingToday = dailyAllToday.filter(n => !(n.completed || n.archived)).length;
            const dailyCompletionRate = dailyAllToday.length ? Math.round(dailyCompletedToday / dailyAllToday.length * 100) : 0;
            const dailyCarryovers = daily.filter(n => (n.plannedFor || n.date) < today).length;
            const productionPlannedToday = prod.filter(p => (p.plannedDate || p.date) === today).length;
            const plannedToday = dailyAllToday.length + productionPlannedToday;
            const expectedAckPending = comm.reduce((count, item) => {
                const expected = splitReaderNames(item.requiredReaders || []);
                const confirmed = new Set((item.acknowledgements || []).map(a => normalizeKey(a.operator)));
                return count + expected.filter(name => !confirmed.has(normalizeKey(name))).length;
            }, 0);
            const commWithoutAudience = comm.filter(item => !splitReaderNames(item.requiredReaders || []).length).length;
            const commWithoutAck = comm.filter(item => {
                const expected = splitReaderNames(item.requiredReaders || []);
                if (!expected.length) return !(item.acknowledgements || []).length;
                const confirmed = new Set((item.acknowledgements || []).map(a => normalizeKey(a.operator)));
                return expected.some(name => !confirmed.has(normalizeKey(name)));
            }).length;
            const disciplines = new Map();
            [...daily.map(n => n.dailySector || 'OPERAÇÃO'), ...prod.map(p => p.sector || 'OPERAÇÃO')].forEach(name => disciplines.set(name, (disciplines.get(name) || 0) + 1));
            return { main: main.length, daily: daily.length, production: prod.length, communications: comm.length, commWithoutAck, commWithoutAudience, expectedAckPending, expiredCommunications, dailyCarryovers, overdue: [...main, ...getActiveKanbanLinkedNotes(), ...getActiveCommunicationLinkedNotes()].filter(n => getDeadlineInfo(n).isOverdue).length, plannedToday, dailyAllToday: dailyAllToday.length, dailyCompletedToday, dailyPendingToday, dailyCompletionRate, productionPlannedToday, disciplines: [...disciplines.entries()].sort((a,b) => b[1]-a[1]) };
        }

        const _renderDashboardIntegrated = renderDashboard;
        renderDashboard = function() {
            _renderDashboardIntegrated();
            const container = document.getElementById('dashboardContent');
            if (!container) return;
            const m = getIntegratedDashboardMetrics();
            const disciplineHtml = m.disciplines.length ? m.disciplines.slice(0,5).map(([name,count]) => `<span class="activity-meta-chip">${escapeHTML(name)}: ${count}</span>`).join(' ') : '<span class="governance-muted">Sem atividades distribuídas por disciplina.</span>';
            const block = document.createElement('section');
            block.className = 'dash-card dashboard-integrated';
            block.innerHTML = `<div class="dash-card-header"><span class="dash-card-title">🧭 Visão integrada dos quatro painéis</span><span class="dash-card-note">Situação atual • não representa equipe sincronizada</span></div>
                <div class="dash-kpi-grid">
                    <div class="dash-kpi-card"><span class="dash-kpi-label">Quadro Principal</span><span class="dash-kpi-value">${m.main}</span><span class="dash-kpi-sub">Demandas ativas nos fornos</span></div>
                    <div class="dash-kpi-card"><span class="dash-kpi-label">Plano do Dia</span><span class="dash-kpi-value">${m.daily}</span><span class="dash-kpi-sub">Atividades em execução</span></div>
                    <div class="dash-kpi-card"><span class="dash-kpi-label">Kanban de Produção</span><span class="dash-kpi-value">${m.production}</span><span class="dash-kpi-sub">Itens planejados</span></div>
                    <div class="dash-kpi-card"><span class="dash-kpi-label">Comunicações com ciência pendente</span><span class="dash-kpi-value">${m.commWithoutAck}</span><span class="dash-kpi-sub">${m.expectedAckPending} confirmação(ões) pendente(s) • ${m.commWithoutAudience} sem público definido</span></div>
                </div>
                <div class="dash-legend" style="justify-content:space-between;flex-wrap:wrap;"><span>Planejadas hoje: <strong>${m.plannedToday}</strong></span><span>Plano do Dia concluído: <strong>${m.dailyCompletedToday}/${m.dailyAllToday} (${m.dailyCompletionRate}%)</strong></span><span>Pendentes hoje: <strong>${m.dailyPendingToday}</strong></span><span>Pendências anteriores: <strong>${m.dailyCarryovers}</strong></span><span>Vencidas nos fornos: <strong>${m.overdue}</strong></span><span>Comunicados expirados: <strong>${m.expiredCommunications}</strong></span></div>
                <div class="dash-legend">Distribuição Plano do Dia + Produção: ${disciplineHtml}</div>`;
            container.prepend(block);
            const scheduleHolder = document.createElement('div');
            scheduleHolder.innerHTML = renderDischargeScheduleCard();
            container.prepend(scheduleHolder.firstElementChild);
        };

        function exportIntegratedDataRows() {
            const summary = getIntegratedDashboardMetrics();
            return [
                { 'Indicador': 'Ativas no Quadro Principal', 'Valor': summary.main },
                { 'Indicador': 'Ativas no Plano do Dia', 'Valor': summary.daily },
                { 'Indicador': 'Itens no Kanban de Produção', 'Valor': summary.production },
                { 'Indicador': 'Comunicações', 'Valor': summary.communications },
                { 'Indicador': 'Comunicações sem ciência registrada', 'Valor': summary.commWithoutAck },
                { 'Indicador': 'Comunicados expirados', 'Valor': summary.expiredCommunications },
                { 'Indicador': 'Pendências de dias anteriores no Plano do Dia', 'Valor': summary.dailyCarryovers },
                { 'Indicador': 'Demandas vencidas no Quadro Principal', 'Valor': summary.overdue },
                { 'Indicador': 'Atividades planejadas para hoje', 'Valor': summary.plannedToday },
                { 'Indicador': 'Plano do Dia concluído hoje', 'Valor': summary.dailyCompletedToday },
                { 'Indicador': 'Plano do Dia pendente hoje', 'Valor': summary.dailyPendingToday },
                { 'Indicador': 'Taxa de conclusão do Plano do Dia hoje (%)', 'Valor': summary.dailyCompletionRate },
                { 'Indicador': 'Confirmações de ciência pendentes', 'Valor': summary.expectedAckPending },
                { 'Indicador': 'Comunicações sem público esperado definido', 'Valor': summary.commWithoutAudience }
            ];
        }

        function inspectFileLocalDivergence() {
            // Não há mais arquivo HTML com dados embutidos para divergir.
            return { divergent: false, embeddedSavedAt: 0, localSavedAt: 0, localDataPresent: false };
        }
        (function init() {
            populateFurnaceSelects();
            startLiveClock();
            updateFilterPillsUI();
            // Firebase é a única fonte de dados: aguarda a conexão e o primeiro
            // snapshot do nó "panel" antes de carregar o painel. Sem Firebase
            // configurado, mostra a tela de configuração e o quadro vazio.
            const ready = window.FBReady || Promise.reject(new Error('firebase-bridge.js não carregou.'));
            ready.then(() => {
                notes = loadNotes();
                loadExtraBoards();
                loadGovernanceState();
                loadDischargeSchedule();
                migrateLegacyKanbanSourceLinks();
                freezeLegacyDeadlineDefaults();
                const dailyDateFilter = document.getElementById('dailyPlanDateFilter');
                if (dailyDateFilter) dailyDateFilter.value = '';
                const dailyShiftFilter = document.getElementById('dailyPlanShiftFilter');
                if (dailyShiftFilter) dailyShiftFilter.value = 'all';
                const productionShiftFilter = document.getElementById('productionShiftFilter');
                if (productionShiftFilter) productionShiftFilter.value = 'all';
                renderBoard();
                renderExtraBoards();
                if (automationConfig && automationConfig.autoSendOnLoad && automationConfig.webhookUrl) {
                    setTimeout(() => dispatchOverdueEmails(true), 1500);
                }
            }).catch((error) => {
                console.warn('Firebase não configurado ou indisponível:', error);
                const setup = document.getElementById('firebaseSetup');
                if (setup) setup.style.display = 'block';
                renderBoard();
                renderExtraBoards();
            });
        })();
