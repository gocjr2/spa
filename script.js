/* ======================================================
   TAG DEFINITIONS (single source of truth)
====================================================== */
const TAGS = {
    voids: new Set(["img", "input", "br", "hr", "meta", "link"]),
    html: new Set([
        "a", "abbr", "address", "article", "aside", "audio",
        "b", "blockquote", "button",
        "canvas", "code",
        "div", "dl", "dt", "dd",
        "em",
        "footer", "form",
        "h1", "h2", "h3", "h4", "h5", "h6",
        "header",
        "img", "input", "br", "hr", "meta", "link",
        "label", "li",
        "main", "nav",
        "ol", "option",
        "p", "pre",
        "section", "select", "span",
        "table", "tbody", "thead", "tr", "td", "th",
        "textarea",
        "ul", "video"
    ])
};

/* ======================================================
   REACTIVE STATE
====================================================== */
class ReactiveState {
    constructor(initial = {}, notify) {
        this._state = { ...initial };
        this._notify = notify;
    }

    get(key) {
        return this._state[key];
    }

    set(key, value) {
        if (Object.is(this._state[key], value)) return;
        this._state[key] = value;
        this._notify();
    }

    update(obj) {
        let dirty = false;
        for (const k in obj) {
            if (!Object.is(this._state[k], obj[k])) {
                this._state[k] = obj[k];
                dirty = true;
            }
        }
        if (dirty) this._notify();
    }

    snapshot() {
        return { ...this._state };
    }
}

/* ======================================================
   TREE BUILDER (VDOM)
====================================================== */
class TreeBuilder {
    constructor() {
        this.reset();
    }

    open(tag, context, attrs = {}) {
        if (context && typeof context === "object" && !Array.isArray(context)) {
            attrs = context;
            context = null;
        }

        const cleanAttrs = {};
        const events = {};
        let key = null;

        for (const k in attrs) {
            if (k === "key") key = attrs[k];
            else if (k.startsWith("on") && typeof attrs[k] === "function") {
                events[k.slice(2)] = attrs[k];
            } else {
                cleanAttrs[k] = attrs[k];
            }
        }

        const node = {
            tag,
            key,
            attrs: cleanAttrs,
            events,
            children: []
        };

        this.stack[this.stack.length - 1].children.push(node);

        if (!TAGS.voids.has(tag)) {
            this.stack.push(node);
        }

        if (typeof context === "string" || typeof context === "number") {
            this.text(String(context));
        }
    }

    text(value) {
        this.stack[this.stack.length - 1].children.push({
            type: "text",
            value
        });
    }

    close() {
        if (this.stack.length > 1) {
            this.stack.pop();
        }
    }

    reset() {
        this.tree = [];
        this.stack = [{ children: this.tree }];
    }
}

/* ======================================================
   RENDERER (DOM + EVENT DELEGATION)
====================================================== */
class Renderer {
    constructor(root) {
        this.root = root;
        this.events = new Map();
        this.uid = 0;
    }

    render(tree) {
        const frag = document.createDocumentFragment();
        tree.forEach(n => frag.appendChild(this.create(n)));
        return frag;
    }

    create(node) {
        if (node.type === "text") {
            return document.createTextNode(node.value);
        }

        const el = document.createElement(node.tag);
        const id = ++this.uid;

        el.dataset.eid = id;
        if (node.key != null) el.dataset.key = node.key;

        for (const k in node.attrs) {
            el.setAttribute(k, node.attrs[k]);
        }

        for (const evt in node.events) {
            this.bind(evt, id, node.events[evt]);
        }

        node.children.forEach(c => el.appendChild(this.create(c)));
        return el;
    }

    bind(event, id, handler) {
        if (!this.events.has(event)) {
            this.events.set(event, new Map());
            this.root.addEventListener(event, e => this.dispatch(event, e));
        }
        this.events.get(event).set(id, handler);
    }

    unbindAll(id) {
        for (const map of this.events.values()) {
            map.delete(id);
        }
    }

    dispatch(event, e) {
        let el = e.target;
        const map = this.events.get(event);

        while (el && el !== this.root) {
            const id = el.dataset?.eid;
            if (id && map?.has(+id)) {
                map.get(+id).call(el, e);
                return;
            }
            el = el.parentNode;
        }
    }
}

/* ======================================================
   RECONCILER (DIFF + PATCH + KEYS)
====================================================== */
class Reconciler {
    constructor(renderer) {
        this.r = renderer;
    }

    patch(parent, oldN = [], newN = []) {
        const keyedOld = new Map();
        oldN.forEach((n, i) => {
            if (n?.key != null) keyedOld.set(n.key, { node: n, index: i });
        });

        let domIndex = 0;

        newN.forEach((n, i) => {
            let match = null;
            let dom = parent.childNodes[domIndex];

            if (n.key != null && keyedOld.has(n.key)) {
                const { node, index } = keyedOld.get(n.key);
                match = node;
                dom = parent.childNodes[index];
            }

            if (!match && !oldN[i]) {
                parent.insertBefore(this.r.create(n), dom || null);
            } else if (match) {
                this.patchNode(dom, match, n);
                domIndex++;
            } else {
                this.patchNode(dom, oldN[i], n);
                domIndex++;
            }
        });

        while (parent.childNodes.length > newN.length) {
            const el = parent.lastChild;
            this.r.unbindAll(+el.dataset?.eid);
            parent.removeChild(el);
        }
    }

    patchNode(dom, o, n) {
        if (n.type === "text") {
            if (dom.nodeValue !== n.value) {
                dom.nodeValue = n.value;
            }
            return;
        }

        if (o.tag !== n.tag) {
            dom.replaceWith(this.r.create(n));
            return;
        }

        if (o.events !== n.events) {
            this.r.unbindAll(+dom.dataset.eid);
            for (const evt in n.events) {
                this.r.bind(evt, +dom.dataset.eid, n.events[evt]);
            }
        }

        this.updateAttrs(dom, o.attrs, n.attrs);
        this.patch(dom, o.children, n.children);
    }

    updateAttrs(el, oldA, newA) {
        for (const k in oldA) {
            if (!(k in newA)) el.removeAttribute(k);
        }
        for (const k in newA) {
            if (oldA[k] !== newA[k]) {
                el.setAttribute(k, newA[k]);
            }
        }
    }
}

/* ======================================================
   HTML HANDLER (DSL / API)
====================================================== */
class HtmlHandler {
    static #gen = false;

    static elementGenerator() {
        if (this.#gen) return;
        this.#gen = true;

        TAGS.html.forEach(tag => {
            HtmlHandler.prototype[tag] = function (context, attrs) {
                this.builder.open(tag, context, attrs);
                if (TAGS.voids.has(tag)) this.builder.close();
                return this;
            };
        });
    }

    constructor(selector) {
        HtmlHandler.elementGenerator();

        this.root = document.querySelector(selector);
        if (!this.root) throw new Error("Root não encontrado");

        this.builder = new TreeBuilder();
        this.renderer = new Renderer(this.root);
        this.reconciler = new Reconciler(this.renderer);

        this.oldTree = [];
        this.state = new ReactiveState({}, () => this.render());
        this._effect = null;
    }

    effect(fn) {
        this._effect = fn;
        this.render();
        return this;
    }

    end() {
        this.builder.close();
        return this;
    }

    render() {
        try {
            if (this._effect) this._effect(this);

            // auto-close safety
            while (this.builder.stack.length > 1) {
                this.builder.close();
            }

            if (!this.oldTree.length) {
                this.root.appendChild(this.renderer.render(this.builder.tree));
            } else {
                this.reconciler.patch(
                    this.root,
                    this.oldTree,
                    this.builder.tree
                );
            }

            // cheap clone (tree is data-only)
            this.oldTree = JSON.parse(JSON.stringify(this.builder.tree));
            this.builder.reset();
        } catch (e) {
            console.error(e);
        }
        return this;
    }
}

/* ======================================================
   SPA (State / Router)
====================================================== */
class SPA {
    constructor({ navbarSelector, mainSelector, endpoints }) {
        this.endpoints = endpoints;
        this.layouts = {}
        /* ===============================
           Apps (VDOM roots)
        =============================== */
        this.navbarApp = new HtmlHandler(navbarSelector);
        this.mainApp = new HtmlHandler(mainSelector);

        this.preloadNavbar = this.navbarApp.root.previousElementSibling || false;
        this.preloadMain = this.mainApp.root.previousElementSibling || false;

        /* ===============================
           Cache
        =============================== */
        this.pageCache = new Map();

        /* ===============================
           Router State
        =============================== */
        this.routeState = new ReactiveState({
            path: location.pathname
        }, () => this.onRouteChange());

        /* ===============================
           navbar State
        =============================== */
        this.navbarState = new ReactiveState({
            items: [],
            loading: true,
            error: null
        }, () => this.navbarApp.render());

        /* ===============================
           main State
        =============================== */
        this.mainState = new ReactiveState({
            page: null,
            loading: true,
            error: null,
            transitioning: false
        }, () => this.mainApp.render());

        /* ===============================
           Route Guards
        =============================== */
        this.guards = [];

        /* ===============================
           Browser Events
        =============================== */
        window.addEventListener("popstate", () => {
            this.routeState.set("path", location.pathname);
        });
    }

    /* =====================================================
       PUBLIC API
    ====================================================== */

    start() {
        this.loadnavbar();
        this.loadPage(this.routeState.get("path"));
        this.mountnavbar();
        this.mountmain();
    }

    navigate(path) {
        if (path === this.routeState.get("path")) return;

        this.runGuards(path).then(allowed => {
            if (allowed !== true) {
                if (typeof allowed === "string") {
                    this.navigate(allowed);
                }
                return;
            }

            history.pushState(null, "", path);
            this.routeState.set("path", path);
        });
    }

    addGuard(fn) {
        this.guards.push(fn);
    }

    preload(path) {
        if (!this.pageCache.has(path)) {
            this.loadPage(path);
        }
    }

    /* =====================================================
       ROUTER
    ====================================================== */

    async onRouteChange() {
        const path = this.routeState.get("path");
        this.mainState.set("transitioning", true);
        await this.loadPage(path);
        this.mainState.set("transitioning", false);
    }

    async runGuards(path) {
        for (const guard of this.guards) {
            const res = await guard(path);
            if (res !== true) return res;
        }
        return true;
    }

    /* =====================================================
       DATA LOADING
    ====================================================== */

    async loadnavbar() {
        this.navbarState.update({ loading: true, error: null });

        try {
            const res = await fetch(this.endpoints.navbar);
            if (!res.ok) throw new Error(res.statusText);

            const data = await res.json();

            this.navbarState.update({
                items: data,
                loading: false
            });
        } catch (err) {
            this.navbarState.update({
                error: err.message,
                loading: false
            });
        }
    }

    async loadPage(path, { force = false } = {}) {
        if (!force && this.pageCache.has(path)) {
            this.mainState.update({
                page: this.pageCache.get(path),
                loading: false,
                error: null
            });
            return;
        }

        this.mainState.update({
            loading: true,
            error: null
        });

        try {
            const res = await fetch(`${this.endpoints.main}${path}`);
            if (!res.ok) throw new Error(res.statusText);

            const data = await res.json();
            this.pageCache.set(path, data);

            this.mainState.update({
                page: data,
                loading: false
            });
        } catch (err) {
            this.mainState.update({
                error: err.message,
                loading: false
            });
        }
    }

    /* =====================================================
       RENDERING
    ====================================================== */

    mountnavbar() {
        this.navbarApp.effect(h => {
            const { items, loading, error } = this.navbarState.snapshot();

            h.nav().ul();

            if (loading) {
                h.li("Carregando...");
            } else if (error) {
                h.li("Erro: " + error);
            } else {
                items.forEach(link => {
                    h.li({ key: link.path })
                        .a(link.label, {
                            href: link.path,
                            onclick: e => {
                                e.preventDefault();
                                this.navigate(link.path);
                            },
                            onmouseover: () => this.preload(link.path)
                        })
                        .end();
                });
            }

            h.end().end();
        });
    }

    mountmain() {
        this.mainApp.effect(h => {
            const {
                page,
                loading,
                error,
                transitioning
            } = this.mainState.snapshot();

            h.main({
                class: transitioning ? "fade-out" : "fade-in"
            });

            if (loading) {
                h.p("Carregando...");
            } else if (error) {
                h.h2("Erro");
                h.p(error);
            } else if (page) {
                this.renderLayout(h, page);
            }

            h.end();
        });
    }

    /* =====================================================
       LAYOUT SYSTEM
    ====================================================== */

    renderLayout(h, page) {
        const layout = this.layouts?.[page.layout] || this.defaultLayout;
        layout.call(this, h, page);
    }

    defaultLayout(h, page) {
        h.h1(page.title);
        h.p(page.body);
    }

    setLayouts(layouts) {
        for (let key in layouts) {
            this.setLayout(key, layouts[key])
        }
    }

    setLayout(key, value) {
        if (typeof this.layouts[key] === 'undefined') this.layouts[key] = value;

        return this;
    }

}
