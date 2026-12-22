import { render } from "preact";
import { App } from "./App";
import editorStyles from "./App.css?inline";
import helpStyles from "./help/help-styles.css?inline";

// Vite bundles regular CSS imports into a stylesheet shared by all webviews.
const style = document.createElement("style");
style.textContent = `${editorStyles}\n${helpStyles}`;
document.head.append(style);

render(<App />, document.getElementById("webviewRoot")!);
