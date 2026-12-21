// Bundled by tools/e2e/run.mjs with esbuild so the offline harness can load
// the shipped lib/client.js without a real DSH host.
import * as ReactNS from "react";
import * as ReactDOMNS from "react-dom";
import * as ReactDOMClientNS from "react-dom/client";
import * as jsxRuntimeNS from "react/jsx-runtime";

const React = ReactNS.default ?? ReactNS;
const ReactDOM = ReactDOMNS.default ?? ReactDOMNS;
const ReactDOMClient = ReactDOMClientNS.default ?? ReactDOMClientNS;
const jsxRuntime = jsxRuntimeNS.default ?? jsxRuntimeNS;

window.__E2E_VENDOR__ = { react: React, react_dom: ReactDOM, react_dom_client: ReactDOMClient, react_jsx_runtime: jsxRuntime };
