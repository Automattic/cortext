// A property reference in a template is a blank each row fills in, so it
// reads as one: its name in brackets, on a gray pill in the palette's
// grays. Rows keep the faded name. Both template editors, full screen and
// the peek, add it to their canvas, and templates lists to the start they
// show of each template.
export function templateReferencesCss( scope ) {
	return `
	${ scope } .cortext-property[data-crtxt-empty] {
		opacity: 1;
		padding: 0.05em 0.45em;
		border-radius: 1em;
		background: var(--cortext-gray-100);
		color: var(--cortext-text-muted);
		font-size: 0.85em;
		white-space: nowrap;
		-webkit-box-decoration-break: clone;
		box-decoration-break: clone;
	}

	${ scope } .cortext-property[data-crtxt-empty]::before {
		content: "[";
	}

	${ scope } .cortext-property[data-crtxt-empty]::after {
		content: "]";
	}
`;
}

export const TEMPLATE_REFERENCES_CSS = templateReferencesCss(
	'.editor-styles-wrapper'
);
