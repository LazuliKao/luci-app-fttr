import { registerHooks } from "node:module";

registerHooks({
	load(url, context, nextLoad) {
		if (url.endsWith(".scss?inline") || url.endsWith(".scss")) {
			return {
				format: "module",
				source: "export default '';",
				shortCircuit: true,
			};
		}
		return nextLoad(url, context);
	},
});
