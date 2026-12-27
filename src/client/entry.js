// Client entry: host wiring (inject/apply). The DSH wrapper is added by tools/build.mjs.
import "./styles.js";
import { NS, readSettingsOnce, invalidateSettingsCache, bridgeDescribe, bridgeMutate } from "./bridge.js";
import { tt, activityText, uiLangRevision, getLocaleFace, setLocaleFace, setSidebarEntryController, setSlashCommandsController, setComposerSwitcherController, setActivityPanelController, subscribeUiLocale, notifyUiLocale, resolveUiLocale, getUiLocale, adoptUiLang, panelLabel } from "./i18n.js";
import { ENGINES, engineLabel, filterEnabledEngines } from "./catalog.js";
import { setOpenInSidebarBrowser, notifyProviderChange } from "./state.js";
import { FreeSearchPanelIcon } from "./components.js";
import { ActivityBody, ActivityTitle } from "./activity.js";
import { ComposerEngineSwitcher } from "./composer_switcher.js";
import { FreeSearchPage, FreeSearchSummary, FreeSearchCard } from "./settings.js";


const inject = ["slots", "commandUi"];

function apply(ctx) {
  ctx.inject(["locale"], (sctx) => {
    sctx.effect(() => {
      const face = sctx.get("locale");
      setLocaleFace(face);
      const unsubscribe = typeof face?.subscribe === "function"
        ? face.subscribe(notifyUiLocale)
        : sctx.on("locale/change", notifyUiLocale);
      notifyUiLocale();
      return () => {
        unsubscribe?.();
        if (getLocaleFace() === face) {
          setLocaleFace(null);
          notifyUiLocale();
        }
      };
    }, "free-search: UI locale");
  });
  // Share the startup read; late responses must not overwrite a card's newer read/save.
  const initialUiLangRevision = uiLangRevision;
  const initialSettings = readSettingsOnce();
  ctx.effect(() => {
    let active = true;
    initialSettings.then((result) => {
      if (!active || uiLangRevision !== initialUiLangRevision || !result?.ok) return;
      const view = result.value.namespaces.find((n) => n.ns === NS);
      if (view) adoptUiLang(view.value?.uiLang);
    }).catch(() => {});
    return () => { active = false; };
  }, "free-search: initial UI preference");
  // 挂插件页 slot：侧栏 插件 → 已安装 → free-search → 行配置页。
  // rc.1 废弃了旧版设置页的插件配置 slot，只保留 plugins.row.config；
  // key 规则见 ui-plugin-manager 的 rowConfigKey：<包名>#<patch 里声明的行 id>。
  // 配置读写走自建 bridge（按页面 base 解析 api/dsh-free-search-settings），不依赖 dsh-web-ui。
  let sidebarSeatReady = false;
  let sidebarEntryDispose = null;
  let sidebarEntryEnabled = true;
  let sidebarEntryLoaded = false;
  const syncSidebarEntry = (enabled) => {
    sidebarEntryEnabled = enabled !== false;
    if (!sidebarSeatReady || !sidebarEntryLoaded) return;
    if (sidebarEntryEnabled && sidebarEntryDispose === null) {
      sidebarEntryDispose = ctx.slots.register(
        {
          name: "sidebar.panellist",
          id: "dsh-free-search",
          order: 30,
          label: () => panelLabel(),
        },
        FreeSearchPanelIcon
      );
    } else if (!sidebarEntryEnabled && sidebarEntryDispose !== null) {
      sidebarEntryDispose();
      sidebarEntryDispose = null;
    }
  };
  setSidebarEntryController(syncSidebarEntry);
  ctx.slots.inject("sidebar.panellist", () => {
    sidebarSeatReady = true;
    let label = panelLabel();
    const unsubscribe = subscribeUiLocale(() => {
      const nextLabel = panelLabel();
      if (label === nextLabel) return;
      label = nextLabel;
      if (sidebarEntryDispose !== null) {
        sidebarEntryDispose();
        sidebarEntryDispose = null;
      }
      syncSidebarEntry(sidebarEntryEnabled);
    });
    initialSettings
      .then((result) => {
        if (!sidebarSeatReady) return;
        const view = result?.ok ? result.value.namespaces.find((n) => n.ns === NS) : undefined;
        sidebarEntryLoaded = true;
        syncSidebarEntry(view?.value?.sidebarEntry !== false);
      })
      .catch(() => {
        if (!sidebarSeatReady) return;
        sidebarEntryLoaded = true;
        syncSidebarEntry(true);
      });
    return () => {
      unsubscribe();
      sidebarSeatReady = false;
      sidebarEntryLoaded = false;
      setSidebarEntryController(null);
      if (sidebarEntryDispose !== null) {
        sidebarEntryDispose();
        sidebarEntryDispose = null;
      }
    };
  });
  ctx.slots.inject("main", () =>
    ctx.slots.register(
      {
        name: "main",
        key: "dsh-free-search",
      },
      FreeSearchPage
    )
  );
  ctx.slots.inject("plugins.row.config", () =>
    ctx.slots.register(
      {
        name: "plugins.row.config",
        key: "dsh-free-search#web-search-free",
      },
      (slotProps) =>
        slotProps && slotProps.view === "summary"
          ? react_jsx_runtime.jsx(FreeSearchSummary, {})
          : react_jsx_runtime.jsx(FreeSearchCard, { page: true })
    )
  );
  // /free-search-engine 弹出式命令：输入 "/" 选中后弹出引擎列表，点选即切换。
  // 等效于设置页切换引擎+保存；命令只改 provider 配置，搜索仍走回退链。
  // description 必须传函数：ui-commands 读回的是 contribution.description()，
  // 传字符串会抛 TypeError: contribution.description is not a function；该异常
  // 会让整份 "/" 候选列表一起失败，菜单空白、其他命令也一起点不到。
  // #101: also claim the bundle-level seat (keyed by the package name) so the
  // card renders on the bundle page itself, between the description and the
  // rows. The row-level seat stays registered for the older entry point.
  ctx.slots.inject("plugins.bundle.config", () =>
    ctx.slots.register(
      {
        name: "plugins.bundle.config",
        key: "dsh-free-search",
      },
      (slotProps) =>
        slotProps && slotProps.view === "summary"
          ? react_jsx_runtime.jsx(FreeSearchSummary, {})
          : react_jsx_runtime.jsx(FreeSearchCard, { page: true })
    )
  );
  // #144：右侧栏面板。宿主 0.2.2-rc.1+ 才有 sidebarRightTabs / sidebarRight，
  // 旧宿主上这两个服务不存在——必须整体跳过，不能让插件因为缺服务而失败。
  const ACTIVITY_TAB_ID = "dsh-free-search-activity";
  const ACTIVITY_TAB_KIND = "free-search-activity";
  let activitySeatReady = false;
  let activityDispose = null;
  // 只有 ctx.inject 回调里的子上下文才有权访问 sidebarRightTabs；
  // 在根 ctx 上读这个属性会直接抛 "without inject"。
  let activityCtx = null;
  const mountActivity = () => {
    if (!activitySeatReady || activityDispose !== null) return;
    const owner = activityCtx;
    if (owner === null) return;
    // 夹具/旧宿主可能注入了座位但没有服务实体：没有 register 就整体跳过。
    if (typeof owner.sidebarRightTabs?.register !== "function") return;
    const disposeType = ctx.effect(
      () => owner.sidebarRightTabs.register({
        id: ACTIVITY_TAB_ID,
        kind: ACTIVITY_TAB_KIND,
        priority: "extension",
        title: () => activityText(getUiLocale()).title,
        guide: [{
          id: "activity",
          commandId: "free-search.activity",
          order: 20,
          title: () => activityText(getUiLocale()).guide,
          description: () => activityText(getUiLocale()).guideDesc,
          icon: FreeSearchPanelIcon,
        }],
      }),
      "free-search: activity tab type"
    );
    const bodyDispose = ctx.slots.inject("sidebar.right.pane.tab", () =>
      ctx.slots.register(
        { name: "sidebar.right.pane.tab", key: ACTIVITY_TAB_ID },
        (slotProps) =>
          react_jsx_runtime.jsx(ActivityBody, {
            sessionId: slotProps?.sessionId,
            onOpenSettings: () => {
              try {
                ctx.get("layout")?.selectPanel?.("dsh-free-search");
              } catch {}
            },
          })
      )
    );
    const titleDispose = ctx.slots.inject("sidebar.right.pane.tab.title", () =>
      ctx.slots.register(
        { name: "sidebar.right.pane.tab.title", key: ACTIVITY_TAB_ID },
        ActivityTitle
      )
    );
    activityDispose = () => {
      titleDispose();
      bodyDispose();
      disposeType();
    };
  };
  const unmountActivity = () => {
    if (activityDispose === null) return;
    activityDispose();
    activityDispose = null;
  };
  // 服务存在才挂：ctx.inject 里拿不到就跳过，不影响其它座位。
  try {
    ctx.inject(["sidebarRightTabs"], (sctx) => {
      sctx.effect(() => {
        activityCtx = sctx;
        activitySeatReady = true;
        // 面板只依赖 sidebarRightTabs。侧栏浏览器（sidebarRight）是可选的：
        // 把它列进 inject 会让整个面板在拿不到该服务时一起消失，而且
        // sctx.get 抛错会跳过下面的 mountActivity，指南列表里就没有这一项了。
        try {
          const right = typeof sctx.get === "function" ? sctx.get("sidebarRight") : sctx.sidebarRight;
          setOpenInSidebarBrowser(
            typeof right?.openTab === "function"
              ? (url) => right.openTab("browser", { params: { url } })
              : null
          );
        } catch {
          setOpenInSidebarBrowser(null);
        }
        // 先挂上，再按设置关掉。
        //
        // 原来只在 initialSettings 成功且 activityPanel !== false 时才
        // mountActivity()。那是走桥路的网络请求，请求失败（服务没起来、
        // 401、超时）就什么都不挂，指南列表里连「搜索动态」这一项都没有，
        // 用户只会以为功能没了。面板本身是只读的，挂上再关没有代价。
        mountActivity();
        initialSettings
          .then((result) => {
            const view = result?.ok ? result.value.namespaces.find((n) => n.ns === NS) : undefined;
            if (view?.value?.activityPanel === false) unmountActivity();
          })
          .catch(() => {});
        return () => {
          activitySeatReady = false;
          unmountActivity();
          if (activityCtx === sctx) activityCtx = null;
          setOpenInSidebarBrowser(null);
        };
      }, "free-search: activity panel");
    });
    setActivityPanelController((enabled) => {
      if (!activitySeatReady) return;
      if (enabled !== false) mountActivity();
      else unmountActivity();
    });
  } catch {
    // 旧宿主：没有右侧栏服务，面板整体不出现。
  }
  ctx.inject(["commandUi"], (sctx) => {
    const command = sctx.get("commandUi");
    sctx.effect(() => {
      let active = true;
      let disposeCommands = null;
      const syncSlashCommands = (enabled) => {
        if (!active) return;
        if (enabled !== false && disposeCommands === null) {
          disposeCommands = registerSlashCommands();
        } else if (enabled === false && disposeCommands !== null) {
          disposeCommands();
          disposeCommands = null;
        }
      };
      setSlashCommandsController(syncSlashCommands);
      let language = getUiLocale();
      const unsubscribe = subscribeUiLocale(() => {
        const nextLanguage = getUiLocale();
        if (language === nextLanguage) return;
        language = nextLanguage;
        if (disposeCommands !== null) {
          disposeCommands();
          disposeCommands = registerSlashCommands();
        }
      });
      initialSettings
        .then((result) => {
          const view = result?.ok ? result.value.namespaces.find((n) => n.ns === NS) : undefined;
          syncSlashCommands(view?.value?.slashCommands !== false);
        })
        .catch(() => syncSlashCommands(true));
      return () => {
        active = false;
        unsubscribe();
        setSlashCommandsController(null);
        if (disposeCommands !== null) {
          disposeCommands();
          disposeCommands = null;
        }
      };
    }, "free-search: slash commands");
    function registerSlashCommands() {
      const dispose = command.register({
        name: "free-search-engine",
        description: () => tt(getUiLocale()).switchEngine,
        available: () => true,
        ui: {
          kind: "popupSelect",
          options: async () => {
            const result = await bridgeDescribe();
            const view = result.ok ? result.value.namespaces.find((n) => n.ns === NS) : undefined;
            const activeUiLocale = resolveUiLocale(view?.value?.uiLang);
            const t = tt(activeUiLocale);
            const current = view?.value?.provider || view?.effectiveProvider || "bing";
            return filterEnabledEngines(ENGINES, view)
              .map((e) => ({
                id: e.id,
                label: `${engineLabel(e, activeUiLocale)} · ${e.badge === "AUTO" ? t.engineAuto : e.badge === "MULTI" ? t.engineMulti : e.badge === "FREE" ? t.engineFree : "API Key"}`,
                detail: e.id === current ? t.engineCurrent : undefined,
                active: e.id === current,
              }));
          },
          onSelect: async (option) => {
            await bridgeMutate({ ns: NS, ops: [{ op: "set", path: ["provider"], value: option.id }] });
            invalidateSettingsCache();
            notifyProviderChange(option.id);
          },
        },
      });
      const openPanel = command.register({
        name: "free-search",
        description: () => tt(getUiLocale()).openPanel,
        available: () => true,
        ui: {
          kind: "action",
          run: () => {
            try {
              ctx.get("layout")?.selectPanel?.("dsh-free-search");
            } catch {}
          },
        },
      });
      return () => {
        dispose();
        openPanel();
      };
    }
  });
  // 输入栏模型切换器左侧的搜索引擎热切换下拉菜单（默认开启，可由设置页 composerSwitcher 开关热切换）。
  // 宿主在 conversation.input.right 紧邻 conversation.input.model 之前渲染；
  // 旧宿主没有该座位时整体跳过，不影响其它功能。
  let composerSwitcherSeatReady = false;
  let composerSwitcherDispose = null;
  const syncComposerSwitcher = (enabled) => {
    if (!composerSwitcherSeatReady) return;
    if (enabled !== false && composerSwitcherDispose === null) {
      composerSwitcherDispose = ctx.slots.register(
        {
          name: "conversation.input.right",
          id: "dsh-free-search-engine",
          order: 100,
        },
        (slotProps) =>
          react_jsx_runtime.jsx(ComposerEngineSwitcher, {
            sessionId: slotProps?.sessionId,
            onOpenSettings: () => {
              try {
                ctx.get("layout")?.selectPanel?.("dsh-free-search");
              } catch {}
            },
          })
      );
    } else if (enabled === false && composerSwitcherDispose !== null) {
      composerSwitcherDispose();
      composerSwitcherDispose = null;
    }
  };
  setComposerSwitcherController(syncComposerSwitcher);
  try {
    ctx.slots.inject("conversation.input.right", () => {
      composerSwitcherSeatReady = true;
      // 先挂上（默认开启），再按持久化设置决定是否卸载；请求失败仍保持开启。
      syncComposerSwitcher(true);
      initialSettings
        .then((result) => {
          if (!composerSwitcherSeatReady) return;
          const view = result?.ok ? result.value.namespaces.find((n) => n.ns === NS) : undefined;
          if (view?.value?.composerSwitcher === false) syncComposerSwitcher(false);
        })
        .catch(() => {});
      return () => {
        composerSwitcherSeatReady = false;
        setComposerSwitcherController(null);
        if (composerSwitcherDispose !== null) {
          composerSwitcherDispose();
          composerSwitcherDispose = null;
        }
      };
    });
  } catch {
    setComposerSwitcherController(null);
    // 旧宿主：没有输入栏右侧槽位，跳过。
  }
}

export { apply, inject };
