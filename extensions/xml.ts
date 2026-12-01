/** Shared XML parsing (used by discovery, read and status paths). */

export type XmlNode = {
	tag: string;
	attrs: Record<string, string>;
	children: XmlNode[];
	text?: string;
};

/** Strip a namespace prefix ("d:href" → "href"). */
export function localName(tag: string): string {
	return tag.split(":").pop() || "";
}

/** Find all descendant elements whose local name matches `needle`. */
export function findAll(root: XmlNode | null, needle: string): XmlNode[] {
	const out: XmlNode[] = [];
	if (!root) return out;
	function walk(node: XmlNode) {
		if (localName(node.tag).toLowerCase() === needle.toLowerCase()) out.push(node);
		for (const child of node.children) walk(child);
	}
	walk(root);
	return out;
}

export function findText(root: XmlNode | null, needle: string): string {
	const node = findAll(root, needle)[0];
	if (!node) return "";
	return (node.text || "").trim();
}

/** Minimal recursive-descent XML parser. */
export function parseXml(body: string): XmlNode | null {
	let i = 0;
	const len = body.length;

	// Skip an XML declaration (`<?xml ...?>`) if present so the document root is
	// parsed rather than the declaration itself.
	if (body.startsWith("<?xml")) {
		const end = body.indexOf("?>");
		if (end !== -1) i = end + 2;
	}
	// Skip any whitespace after the declaration so `parseElement` always sees the
	// root element and not a leftover newline.
	ws();

	function ws() {
		while (i < len && /[\t\n\r ]/.test(body[i])) i++;
	}

	function parseAttrs(): Record<string, string> {
		const attrs: Record<string, string> = {};
		ws();
		while (i < len && body[i] !== ">" && body[i] !== "/" && body[i] !== "?") {
			let name = "";
			while (i < len && body[i] !== "=" && !/[\t\n\r ]/.test(body[i])) {
				name += body[i];
				i++;
			}
			if (!name) break;
			while (i < len && /[\t\n\r ]/.test(body[i])) i++;
			if (body[i] === "=") i++;
			ws();
			const quote = body[i];
			if (quote !== '"' && quote !== "'") {
				let value = "";
				while (i < len && body[i] !== " " && body[i] !== ">" && body[i] !== "/") {
					value += body[i];
					i++;
				}
				attrs[name.trim().toLowerCase()] = value;
				continue;
			}
			i++;
			let value = "";
			while (i < len && body[i] !== quote) {
				value += body[i];
				i++;
			}
			if (i < len) i++;
			attrs[name.trim().toLowerCase()] = value;
			ws();
		}
		return attrs;
	}

	function parseElement(): XmlNode | null {
		if (body[i] !== "<") return null;
		i++;
		let tag = "";
		while (i < len && body[i] !== ">" && body[i] !== " ") tag += body[i++];
		const attrs = parseAttrs();
		ws();
		if (i < len && body[i] === "/") {
			// Self-closing element (`<tag .../>`).
			i++; // consume '/'
			if (i < len && body[i] === ">") i++;
			return { tag, attrs, children: [], text: undefined };
		}
		if (i < len && body[i] === ">") {
			i++; // consume '>'
			ws();
			// Empty element (`<tag></tag>`) when the closing tag follows immediately.
			const close = `</${tag}>`;
			if (body.slice(i, i + close.length) === close) {
				i += close.length;
				return { tag, attrs, children: [], text: undefined };
			}
		}
		const children: XmlNode[] = [];
		let text = "";
		while (i < len && !(body[i] === "<" && body[i + 1] === "/")) {
			if (body[i] === "<") {
				if (body.slice(i, i + 9) === "<![CDATA[") {
					// CDATA section: treat it as element text.
					const end = body.indexOf("]]>", i);
					text += body.slice(i + 9, end === -1 ? len : end);
					i = end === -1 ? len : end + 3;
					continue;
				}
				const child = parseElement();
				if (child) children.push(child);
			} else {
				text += body[i];
				i++;
			}
		}
		// consume the closing tag `</tag>`
		if (i < len && body[i] === "<" && body[i + 1] === "/") {
			i += 2;
			while (i < len && body[i] !== ">") i++;
			if (i < len) i++;
		}
		return { tag, attrs, children, text: text.trim() };
	}

	const root = parseElement();
	return root;
}
