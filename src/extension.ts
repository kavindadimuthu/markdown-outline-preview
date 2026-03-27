import * as vscode from 'vscode';

// Heading interface to represent markdown headings
interface Heading {
	text: string;
	level: number;
	line: number;
	id: string;
}

// Tree item for outline view
class OutlineTreeItem extends vscode.TreeItem {
	constructor(
		public readonly heading: Heading,
		public readonly collapsibleState: vscode.TreeItemCollapsibleState
	) {
		super(heading.text, collapsibleState);
		this.tooltip = `Line ${heading.line + 1}: ${heading.text}`;
		this.description = `H${heading.level}`;
		this.command = {
			command: 'markdown-outline-preview.navigateToHeading',
			title: 'Navigate to Heading',
			arguments: [heading]
		};
	}
}

// Outline Tree Data Provider
class MarkdownOutlineProvider implements vscode.TreeDataProvider<OutlineTreeItem> {
	private _onDidChangeTreeData = new vscode.EventEmitter<OutlineTreeItem | undefined | void>();
	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
	
	private headings: Heading[] = [];

	refresh(headings: Heading[]): void {
		this.headings = headings;
		this._onDidChangeTreeData.fire();
	}

	getTreeItem(element: OutlineTreeItem): vscode.TreeItem {
		return element;
	}

	getChildren(element?: OutlineTreeItem): Thenable<OutlineTreeItem[]> {
		if (!element) {
			// Root level - return top-level headings
			return Promise.resolve(this.buildTree(this.headings));
		}
		return Promise.resolve([]);
	}

	private buildTree(headings: Heading[]): OutlineTreeItem[] {
		const items: OutlineTreeItem[] = [];
		const stack: { item: OutlineTreeItem; level: number }[] = [];

		for (const heading of headings) {
			const item = new OutlineTreeItem(
				heading,
				vscode.TreeItemCollapsibleState.None
			);

			// Find parent in stack
			while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) {
				stack.pop();
			}

			if (stack.length === 0) {
				// Top-level item
				items.push(item);
			}

			stack.push({ item, level: heading.level });
		}

		return items;
	}
}

// Markdown Preview Panel
class MarkdownPreviewPanel {
	private panel: vscode.WebviewPanel | undefined;
	private outlineProvider: MarkdownOutlineProvider;
	private currentDocument: vscode.TextDocument | undefined;

	constructor(
		private readonly context: vscode.ExtensionContext,
		outlineProvider: MarkdownOutlineProvider
	) {
		this.outlineProvider = outlineProvider;
	}

	public async show(document: vscode.TextDocument) {
		this.currentDocument = document;
		
		if (!this.panel) {
			this.panel = vscode.window.createWebviewPanel(
				'markdownPreview',
				'Markdown Preview',
				vscode.ViewColumn.Beside,
				{
					enableScripts: true,
					retainContextWhenHidden: true
				}
			);

			this.panel.onDidDispose(() => {
				this.panel = undefined;
			});

			// Handle messages from webview
			this.panel.webview.onDidReceiveMessage(
				message => {
					if (message.command === 'ready') {
						this.updatePreview();
					}
				},
				undefined,
				this.context.subscriptions
			);
		}

		this.updatePreview();
	}

	private async updatePreview() {
		if (!this.panel || !this.currentDocument) {
			return;
		}

		const text = this.currentDocument.getText();
		const headings = this.parseHeadings(text);
		
		// Update outline view
		this.outlineProvider.refresh(headings);

		// Render markdown to HTML
		const html = await this.renderMarkdown(text, headings);
		this.panel.webview.html = html;
	}

	private parseHeadings(text: string): Heading[] {
		const headings: Heading[] = [];
		const lines = text.split('\n');
		
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			const match = line.match(/^(#{1,6})\s+(.+)$/);
			
			if (match) {
				const level = match[1].length;
				const text = match[2].trim();
				const id = this.generateId(text);
				
				headings.push({
					text,
					level,
					line: i,
					id
				});
			}
		}
		
		return headings;
	}

	private generateId(text: string): string {
		return text
			.toLowerCase()
			.replace(/[^\w\s-]/g, '')
			.replace(/\s+/g, '-');
	}

	private async renderMarkdown(text: string, headings: Heading[]): Promise<string> {
		// Convert markdown to HTML
		let html = await this.markdownToHtml(text);

		// Add IDs to headings for navigation
		headings.forEach(heading => {
			const headingTag = `<h${heading.level}>`;
			const regex = new RegExp(`${headingTag}${this.escapeRegex(heading.text)}<\\/h${heading.level}>`, 'i');
			html = html.replace(regex, `<h${heading.level} id="${heading.id}">${heading.text}</h${heading.level}>`);
		});

		return this.getHtmlTemplate(html);
	}

	private escapeRegex(text: string): string {
		return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	}

	private async markdownToHtml(markdown: string): Promise<string> {
		// Basic markdown to HTML conversion
		let html = markdown;

		// Headers
		html = html.replace(/^#{6}\s+(.+)$/gm, '<h6>$1</h6>');
		html = html.replace(/^#{5}\s+(.+)$/gm, '<h5>$1</h5>');
		html = html.replace(/^#{4}\s+(.+)$/gm, '<h4>$1</h4>');
		html = html.replace(/^#{3}\s+(.+)$/gm, '<h3>$1</h3>');
		html = html.replace(/^#{2}\s+(.+)$/gm, '<h2>$1</h2>');
		html = html.replace(/^#{1}\s+(.+)$/gm, '<h1>$1</h1>');

		// Bold
		html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
		html = html.replace(/__(.+?)__/g, '<strong>$1</strong>');

		// Italic
		html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
		html = html.replace(/_(.+?)_/g, '<em>$1</em>');

		// Code blocks
		html = html.replace(/```(\w+)?\n([\s\S]*?)```/g, '<pre><code>$2</code></pre>');
		
		// Inline code
		html = html.replace(/`(.+?)`/g, '<code>$1</code>');

		// Links
		html = html.replace(/\[(.+?)\]\((.+?)\)/g, '<a href="$2">$1</a>');

		// Images
		html = html.replace(/!\[(.+?)\]\((.+?)\)/g, '<img src="$2" alt="$1" />');

		// Lists
		html = html.replace(/^\* (.+)$/gm, '<li>$1</li>');
		html = html.replace(/^- (.+)$/gm, '<li>$1</li>');
		html = html.replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>');

		// Ordered lists
		html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

		// Paragraphs
		html = html.replace(/^(?!<[h|u|o|l|p|d]|```)(.+)$/gm, '<p>$1</p>');

		// Line breaks
		html = html.replace(/\n/g, '<br>');

		return html;
	}

	private getHtmlTemplate(content: string): string {
		return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<title>Markdown Preview</title>
	<style>
		body {
			font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
			line-height: 1.6;
			padding: 20px;
			max-width: 900px;
			margin: 0 auto;
			color: var(--vscode-editor-foreground);
			background-color: var(--vscode-editor-background);
		}
		h1, h2, h3, h4, h5, h6 {
			margin-top: 24px;
			margin-bottom: 16px;
			font-weight: 600;
			line-height: 1.25;
			scroll-margin-top: 20px;
		}
		h1 { font-size: 2em; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 0.3em; }
		h2 { font-size: 1.5em; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 0.3em; }
		h3 { font-size: 1.25em; }
		h4 { font-size: 1em; }
		h5 { font-size: 0.875em; }
		h6 { font-size: 0.85em; color: var(--vscode-descriptionForeground); }
		code {
			background-color: var(--vscode-textCodeBlock-background);
			padding: 2px 6px;
			border-radius: 3px;
			font-family: 'Courier New', Courier, monospace;
			font-size: 0.9em;
		}
		pre {
			background-color: var(--vscode-textCodeBlock-background);
			padding: 16px;
			border-radius: 6px;
			overflow: auto;
		}
		pre code {
			padding: 0;
			background-color: transparent;
		}
		a {
			color: var(--vscode-textLink-foreground);
			text-decoration: none;
		}
		a:hover {
			text-decoration: underline;
		}
		ul, ol {
			padding-left: 2em;
		}
		li {
			margin: 0.25em 0;
		}
		img {
			max-width: 100%;
			height: auto;
		}
		blockquote {
			margin: 0;
			padding: 0 1em;
			color: var(--vscode-descriptionForeground);
			border-left: 4px solid var(--vscode-panel-border);
		}
		hr {
			border: 0;
			height: 2px;
			background-color: var(--vscode-panel-border);
			margin: 24px 0;
		}
		table {
			border-collapse: collapse;
			width: 100%;
			margin: 16px 0;
		}
		th, td {
			border: 1px solid var(--vscode-panel-border);
			padding: 8px 12px;
			text-align: left;
		}
		th {
			background-color: var(--vscode-editor-selectionBackground);
			font-weight: 600;
		}
	</style>
</head>
<body>
	${content}
	<script>
		const vscode = acquireVsCodeApi();
		
		// Notify extension that webview is ready
		vscode.postMessage({ command: 'ready' });

		// Smooth scroll to hash on load
		if (window.location.hash) {
			const element = document.querySelector(window.location.hash);
			if (element) {
				element.scrollIntoView({ behavior: 'smooth', block: 'start' });
			}
		}
	</script>
</body>
</html>`;
	}

	public navigateToHeading(heading: Heading) {
		if (this.panel) {
			this.panel.webview.postMessage({
				command: 'navigate',
				id: heading.id
			});
			
			// Update the webview to scroll to the heading
			const currentHtml = this.panel.webview.html;
			const scriptToInject = `
				<script>
					(function() {
						const element = document.getElementById('${heading.id}');
						if (element) {
							element.scrollIntoView({ behavior: 'smooth', block: 'start' });
						}
					})();
				</script>
			`;
			
			// Re-render with scroll script
			if (this.currentDocument) {
				this.updatePreview().then(() => {
					setTimeout(() => {
						if (this.panel) {
							this.panel.webview.postMessage({
								command: 'scrollTo',
								id: heading.id
							});
						}
					}, 100);
				});
			}
		}
	}

	public refresh() {
		if (this.currentDocument) {
			this.updatePreview();
		}
	}
}

export function activate(context: vscode.ExtensionContext) {
	console.log('Markdown Outline Preview extension is now active!');

	// Create outline provider
	const outlineProvider = new MarkdownOutlineProvider();
	
	// Register tree view
	const treeView = vscode.window.createTreeView('markdownOutlineView', {
		treeDataProvider: outlineProvider
	});

	// Create preview panel
	const previewPanel = new MarkdownPreviewPanel(context, outlineProvider);

	// Register command to open preview
	const openPreviewCommand = vscode.commands.registerCommand(
		'markdown-outline-preview.openPreview',
		() => {
			const editor = vscode.window.activeTextEditor;
			if (editor && editor.document.languageId === 'markdown') {
				previewPanel.show(editor.document);
			} else {
				vscode.window.showErrorMessage('Please open a Markdown file first.');
			}
		}
	);

	// Register command to navigate to heading
	const navigateCommand = vscode.commands.registerCommand(
		'markdown-outline-preview.navigateToHeading',
		(heading: Heading) => {
			previewPanel.navigateToHeading(heading);
		}
	);

	// Register command to refresh outline
	const refreshCommand = vscode.commands.registerCommand(
		'markdown-outline-preview.refreshOutline',
		() => {
			previewPanel.refresh();
		}
	);

	// Auto-update on document change
	const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument(e => {
		if (e.document.languageId === 'markdown') {
			previewPanel.refresh();
		}
	});

	// Auto-update on active editor change
	const changeEditorSubscription = vscode.window.onDidChangeActiveTextEditor(editor => {
		if (editor && editor.document.languageId === 'markdown') {
			previewPanel.show(editor.document);
		}
	});

	context.subscriptions.push(
		openPreviewCommand,
		navigateCommand,
		refreshCommand,
		treeView,
		changeDocumentSubscription,
		changeEditorSubscription
	);
}

export function deactivate() {}
