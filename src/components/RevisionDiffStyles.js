import { privateApis as blockEditorPrivateApis } from '@wordpress/block-editor';
import { VisuallyHidden } from '@wordpress/components';
import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { unlock } from '../lock-unlock';

const { usePrivateStyleOverride } = blockEditorPrivateApis
	? unlock( blockEditorPrivateApis )
	: {};

const REVISION_REMOVED_FILTER_SVG = `
<svg
	xmlns="http://www.w3.org/2000/svg"
	viewBox="0 0 0 0"
	width="0"
	height="0"
	focusable="false"
	role="none"
	aria-hidden="true"
	style="visibility: hidden; position: absolute; left: -9999px; overflow: hidden;"
>
	<defs>
		<filter id="revision-removed-filter" x="0" y="0" width="100%" height="100%">
			<feColorMatrix type="matrix"
				values="0.5 0.3 0.2 0 0.15
				        0.2 0.2 0.1 0 0
				        0.2 0.2 0.1 0 0
				        0   0   0   0.8 0"/>
		</filter>
	</defs>
</svg>
`;

// The highlights take the option palette's colors, which follow the light or
// dark palette of the look; the fixed mixes are their fallback.
const ADDED =
	'var(--cortext-option-green-bg, color-mix(in srgb, currentColor 5%, #00a32a 15%))';
const CHANGED =
	'var(--cortext-option-yellow-bg, color-mix(in srgb, currentColor 5%, #dba617 15%))';
const ADDED_LINE = 'var(--cortext-option-green-fg, #00a32a)';
const REMOVED_LINE = 'var(--cortext-option-red-fg, #d63638)';
const CHANGED_LINE = 'var(--cortext-option-yellow-fg, #dba617)';

const REVISION_DIFF_STYLES = `
	.is-revision-added {
		box-shadow: inset 0 0 0 9999px ${ ADDED }, 0 0 0 4px ${ ADDED };
	}
	/* A removed block, images included, is faded by the filter; removed
	   words take the palette's red, which stays readable in dark looks. */
	.is-revision-removed {
		text-decoration: line-through;
		filter: url(#revision-removed-filter);
	}
	.revision-diff-removed {
		text-decoration: line-through;
		color: ${ REMOVED_LINE };
	}
	.is-revision-modified {
		outline: 2px solid ${ CHANGED_LINE } !important;
		outline-offset: 2px;
	}
	/* Property rows sit flush against each other, where outlines would
	   overlap: a changed one gets a tint instead. */
	.cortext-row-detail__property.is-revision-modified {
		outline: none !important;
		border-radius: 4px;
		background: ${ CHANGED };
	}
	/* On a phone with several changes, the one the bar names stands out. */
	[data-cortext-change="other"]:not(.cortext-row-detail__property).is-revision-modified {
		outline-color: color-mix(in srgb, ${ CHANGED_LINE } 45%, transparent) !important;
	}
	[data-cortext-change="current"]:is(.is-revision-added, .is-revision-removed, .is-revision-modified) {
		outline: 2px solid ${ CHANGED_LINE } !important;
		outline-offset: 4px;
	}
	/* The cover reaches the screen's edges, which would cut its outline. */
	[data-type="cortext/document-cover"][data-cortext-change="current"]:is(.is-revision-added, .is-revision-removed, .is-revision-modified) {
		outline-offset: -4px;
	}
	/* The height of the bar and the arrows over it, so neither covers the end. */
	:root[data-cortext-phone] .editor-styles-wrapper .cortext-canvas__editor {
		padding-bottom: 176px;
	}
	.cortext-row-detail__property[data-cortext-change="current"].is-revision-modified {
		outline-offset: -2px;
	}
	.revision-diff-added {
		background-color: ${ ADDED };
		text-decoration: none;
	}
	/* Reset the browser's <mark> highlight, as core's canvas does, so only
	   the wavy line marks a format change. */
	mark.revision-diff-format-added,
	mark.revision-diff-format-removed,
	mark.revision-diff-format-changed {
		background: transparent;
		color: inherit;
		padding: 0;
	}
	.revision-diff-format-added {
		text-decoration: underline wavy ${ ADDED_LINE };
		text-decoration-thickness: 2px;
	}
	.revision-diff-format-removed {
		text-decoration: underline wavy ${ REMOVED_LINE };
		text-decoration-thickness: 2px;
	}
	.revision-diff-format-changed {
		text-decoration: underline wavy ${ CHANGED_LINE };
		text-decoration-thickness: 2px;
	}
`;

// Hidden descriptions the diff marks point to, as core's revisions canvas
// renders them; a screen reader announces them with each mark.
const DIFF_DESCRIPTION_IDS = {
	removed: 'revision-diff-removed-desc',
	added: 'revision-diff-added-desc',
	formatAdded: 'revision-diff-format-added-desc',
	formatRemoved: 'revision-diff-format-removed-desc',
	formatChanged: 'revision-diff-format-changed-desc',
};

const DIFF_FORMAT_TYPES = [
	{
		name: 'revision/diff-removed',
		title: __( 'Removed', 'cortext' ),
		tagName: 'del',
		className: 'revision-diff-removed',
		description: DIFF_DESCRIPTION_IDS.removed,
	},
	{
		name: 'revision/diff-added',
		title: __( 'Added', 'cortext' ),
		tagName: 'ins',
		className: 'revision-diff-added',
		description: DIFF_DESCRIPTION_IDS.added,
	},
	{
		name: 'revision/diff-format-added',
		title: __( 'Format added', 'cortext' ),
		tagName: 'mark',
		className: 'revision-diff-format-added',
		description: DIFF_DESCRIPTION_IDS.formatAdded,
	},
	{
		name: 'revision/diff-format-removed',
		title: __( 'Format removed', 'cortext' ),
		tagName: 'mark',
		className: 'revision-diff-format-removed',
		description: DIFF_DESCRIPTION_IDS.formatRemoved,
	},
	{
		name: 'revision/diff-format-changed',
		title: __( 'Format changed', 'cortext' ),
		tagName: 'mark',
		className: 'revision-diff-format-changed',
		description: DIFF_DESCRIPTION_IDS.formatChanged,
	},
];

function registerDiffFormatTypes() {
	const richText = globalThis?.wp?.richText;
	if ( ! richText?.registerFormatType ) {
		return;
	}
	DIFF_FORMAT_TYPES.forEach( ( { description, ...formatType } ) => {
		richText.registerFormatType( formatType.name, {
			...formatType,
			attributes: { 'aria-describedby': 'aria-describedby' },
			edit: () => null,
		} );
	} );
}

function unregisterDiffFormatTypes() {
	const richText = globalThis?.wp?.richText;
	if ( ! richText?.unregisterFormatType ) {
		return;
	}
	DIFF_FORMAT_TYPES.forEach( ( formatType ) => {
		richText.unregisterFormatType( formatType.name );
	} );
}

let formatRegistrations = 0;

// How long the highlights wait for a picked version's marks before showing on
// the ones on screen.
const SWAP_WAIT_MS = 400;

// The diff marks the canvas paints, block by block. The canvas keeps its
// blocks across versions and repaints their marks a little after a version
// is picked, so a change here is the sign the new ones are on screen.
function paintedMarks() {
	const canvas =
		document.querySelector( 'iframe[name="editor-canvas"]' )
			?.contentDocument ?? document;
	return Array.from(
		canvas.querySelectorAll( '[data-block]' ),
		( block ) =>
			block.className.match(
				/is-revision-(added|removed|modified)/
			)?.[ 1 ] ?? ''
	).join();
}

// The editor package adds the `is-revision-*` classes to changed blocks through
// its own `editor.BlockListBlock` filter. This component adds the rest: the
// inline diff format types and the styles those classes target.
export default function RevisionDiffStyles() {
	useEffect( () => {
		if ( formatRegistrations === 0 ) {
			registerDiffFormatTypes();
		}
		++formatRegistrations;
		return () => {
			formatRegistrations = Math.max( 0, formatRegistrations - 1 );
			if ( formatRegistrations === 0 ) {
				unregisterDiffFormatTypes();
			}
		};
	}, [] );

	// With no revision before it to compare against (the oldest one, or while
	// that one loads), the editor marks the whole document as added. That
	// says nothing, and switching to and from such a revision flashes the
	// page green, so the highlights only show when there is a comparison.
	const { hasComparison, revisionId } = useSelect( ( select ) => {
		const editor = unlock( select( editorStore ) );
		return {
			hasComparison: Boolean(
				editor.isShowingRevisionDiff?.() &&
					editor.getPreviousRevision?.()
			),
			revisionId: editor.getCurrentRevisionId?.() ?? null,
		};
	}, [] );
	// Until then the canvas shows the last version's marks: one with nothing
	// before it has every block marked added. So the highlights turn off when
	// another version is picked and come back once its marks are painted, or
	// after a moment if they don't change.
	const marksAtSwitchRef = useRef( '' );
	const [ shownRevisionId, setShownRevisionId ] = useState( null );
	const showDiff = hasComparison && shownRevisionId === revisionId;
	useEffect( () => {
		marksAtSwitchRef.current = paintedMarks();
		setShownRevisionId( null );
	}, [ revisionId ] );
	useEffect( () => {
		if ( ! hasComparison ) {
			setShownRevisionId( null );
			return undefined;
		}
		let frame;
		const giveUp = window.setTimeout(
			() => setShownRevisionId( revisionId ),
			SWAP_WAIT_MS
		);
		const waitForMarks = () => {
			if ( paintedMarks() !== marksAtSwitchRef.current ) {
				window.clearTimeout( giveUp );
				setShownRevisionId( revisionId );
				return;
			}
			frame = window.requestAnimationFrame( waitForMarks );
		};
		frame = window.requestAnimationFrame( waitForMarks );
		return () => {
			window.clearTimeout( giveUp );
			window.cancelAnimationFrame( frame );
		};
	}, [ hasComparison, revisionId ] );

	usePrivateStyleOverride( {
		css: showDiff ? REVISION_DIFF_STYLES : '',
	} );
	usePrivateStyleOverride( {
		assets: showDiff ? REVISION_REMOVED_FILTER_SVG : '',
		__unstableType: 'svgs',
	} );

	// Says which version the marks in the canvas are for (see RevisionBar).
	const anchorRef = useRef();
	useEffect( () => {
		const root = anchorRef.current?.ownerDocument.documentElement;
		if ( ! root || ! showDiff ) {
			return undefined;
		}
		root.dataset.cortextChanges = revisionId;
		return () => {
			delete root.dataset.cortextChanges;
		};
	}, [ revisionId, showDiff ] );

	return showDiff ? (
		<VisuallyHidden ref={ anchorRef }>
			{ DIFF_FORMAT_TYPES.map( ( { name, title, description } ) => (
				<span key={ name } id={ description }>
					{ title }
				</span>
			) ) }
		</VisuallyHidden>
	) : null;
}
