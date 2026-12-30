"use strict";

/* sabunPepper Editor: レイヤー名・IDのテンプレートメニュー */
Object.assign(window.ConfigEditor.prototype, {
	closeLayerTemplateMenu({ focus = false } = {}) {
		const state = this.layerTemplateMenuState;
		if (!state) return;
		this.layerTemplateMenuState = null;
		state.controller.abort();
		state.root.remove();
		state.child?.remove();
		state.trigger.setAttribute('aria-expanded', 'false');
		if (focus && state.trigger.isConnected) state.trigger.focus();
	},

	toggleLayerTemplateMenu(trigger, layer) {
		const same = this.layerTemplateMenuState?.trigger === trigger;
		this.closeLayerTemplateMenu();
		if (same || !this.layerTemplates.length) return;
		this.finishTextHistoryEdit();
		const controller = new AbortController();
		const state = { trigger, layer, controller, root: null, child: null, group: null };
		this.layerTemplateMenuState = state;
		const signal = controller.signal;
		const buttons = menu => [...menu.querySelectorAll('button:not(:disabled)')];
		const closeChild = () => {
			state.child?.remove(); state.child = null;
			state.group?.setAttribute('aria-expanded', 'false'); state.group = null;
		};
		// top layerへ配置し、カードのoverflowやドラッグ領域で切れないようにする。
		const position = (menu, anchor, child) => {
			const rect = anchor.getBoundingClientRect();
			const width = menu.offsetWidth, height = menu.offsetHeight;
			let left = child ? rect.right - 2 : rect.right - width;
			if (child && left + width > innerWidth - 8) left = rect.left - width + 2;
			menu.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`;
			menu.style.top = `${Math.max(8, Math.min(child ? rect.top : rect.bottom + 3, innerHeight - height - 8))}px`;
		};
		const apply = entry => {
			// 開いた後にプロジェクトや対象が変わっている場合には書き込まない。
			if (!this.config.layers.includes(layer)) { this.closeLayerTemplateMenu(); return; }
			this.finishTextHistoryEdit();
			layer.name = entry.name; layer.id = entry.id;
			const card = trigger.closest('.layer-card');
			card.querySelector('.layer-name').value = layer.name;
			card.querySelector('.layer-id').value = layer.id;
			const title = card.querySelector('.layer-card-title');
			title.textContent = layer.name; title.title = layer.name;
			this.validate(true);
			this.flushLayerNavigatorUpdate();
			this.closeLayerTemplateMenu({ focus: true });
		};
		const openChild = (button, entry, focus = false) => {
			if (state.group !== button) {
				closeChild();
				state.group = button;
				button.setAttribute('aria-expanded', 'true');
				state.child = createMenu(entry.items, entry.name, true);
				position(state.child, button, true);
			}
			if (focus) buttons(state.child)[0]?.focus();
		};
		const createMenu = (entries, label, child = false) => {
			const menu = document.createElement('div');
			menu.className = 'layer-template-menu';
			menu.setAttribute('popover', 'manual');
			menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', label);
			for (const entry of entries) {
				if (entry.type === 'separator') {
					const separator = document.createElement('div');
					separator.className = 'layer-template-separator';
					separator.setAttribute('role', 'separator'); menu.append(separator); continue;
				}
				const button = document.createElement('button');
				button.type = 'button'; button.setAttribute('role', 'menuitem'); button.tabIndex = -1;
				const name = document.createElement('span'); name.textContent = entry.name;
				button.append(name);
				if (entry.type === 'group') {
					button.setAttribute('aria-haspopup', 'menu'); button.setAttribute('aria-expanded', 'false');
					const arrow = this.createIcon('chevron-right');
					arrow.classList.add('layer-template-arrow');
					button.append(arrow);
					button.disabled = !entry.items.some(item => item.type === 'item');
					button.addEventListener('pointermove', () => openChild(button, entry));
					button.addEventListener('click', () => openChild(button, entry, true));
					button.addEventListener('keydown', event => {
						if (event.key === 'ArrowRight') { event.preventDefault(); openChild(button, entry, true); }
					});
				} else {
					const id = document.createElement('span'); id.className = 'layer-template-id'; id.textContent = entry.id;
					button.append(id);
					button.addEventListener('pointermove', () => { if (!child) closeChild(); });
					button.addEventListener('click', () => apply(entry));
				}
				// キーボードで親の別項目へ移動した場合も、以前の子を残さない。
				button.addEventListener('focus', () => { if (!child && state.group !== button) closeChild(); });
				menu.append(button);
			}
			menu.addEventListener('keydown', event => {
				const items = buttons(menu), index = items.indexOf(document.activeElement);
				let next;
				if (event.key === 'ArrowDown') next = (index + 1) % items.length;
				if (event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
				if (event.key === 'Home') next = 0;
				if (event.key === 'End') next = items.length - 1;
				if (next !== undefined && items.length) { event.preventDefault(); items[next].focus(); }
				if (event.key === 'ArrowLeft' && child) {
					event.preventDefault(); const group = state.group; closeChild(); group?.focus();
				}
			});
			document.body.append(menu); menu.showPopover(); return menu;
		};
		const entries = this.layerTemplateMenuItems || this.layerTemplates.map(item => ({ type: 'item', ...item }));
		state.root = createMenu(entries, 'レイヤーテンプレート');
		trigger.setAttribute('aria-expanded', 'true');
		position(state.root, trigger, false);
		buttons(state.root)[0]?.focus({ preventScroll: true });
		const anchorRect = trigger.getBoundingClientRect();
		document.addEventListener('pointerdown', event => {
			if (!state.root.contains(event.target) && !state.child?.contains(event.target) && !trigger.contains(event.target)) this.closeLayerTemplateMenu();
		}, { signal });
		document.addEventListener('keydown', event => {
			if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.closeLayerTemplateMenu({ focus: true }); }
			if (event.key === 'Tab') this.closeLayerTemplateMenu({ focus: true });
		}, { signal, capture: true });
		window.addEventListener('resize', () => this.closeLayerTemplateMenu(), { signal });
		document.addEventListener('scroll', event => {
			if (state.root.contains(event.target) || state.child?.contains(event.target)) {
				if (state.group && state.child) position(state.child, state.group, true);
				return;
			}
			const currentRect = trigger.getBoundingClientRect();
			if (currentRect.top !== anchorRect.top || currentRect.left !== anchorRect.left) this.closeLayerTemplateMenu();
		}, { signal, capture: true });
	}
});
