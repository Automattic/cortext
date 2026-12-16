import {
	privateApis as blockEditorPrivateApis,
	store as blockEditorStore,
} from '@wordpress/block-editor';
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

// How long the highlights wait for a picked version's blocks before showing
// on the ones on screen.
const SWAP_WAIT_MS = 400;

// Whether the canvas has painted these blocks. It renders them a little
// after the store holds them.
function areOnScreen( blocks ) {
	const canvas =
		document.querySelector( 'iframe[name="editor-canvas"]' )
			?.contentDocument ?? document;
	return blocks.every( ( block ) =>
		canvas.querySelector( `[data-block="${ block.clientId }"]` )
	);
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
	const blocks = useSelect(
		( select ) => select( blockEditorStore ).getBlocks(),
		[]
	);
	// The canvas swaps in the next version's blocks a little after it's
	// picked, and paints them a little after that; until then it shows the
	// last one's, marks included: a version with nothing before it has every
	// block marked added. So the highlights turn off when another version is
	// picked and come back once its blocks are painted, or after a moment if
	// they never change.
	const blocksAtSwitchRef = useRef( blocks );
	const [ showDiff, setShowDiff ] = useState( false );
	useEffect( () => {
		blocksAtSwitchRef.current = blocks;
		setShowDiff( false );
		// Only the version picked matters here; the blocks are read as they
		// are at that moment.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ revisionId ] );
	useEffect( () => {
		if ( ! hasComparison ) {
			setShowDiff( false );
			return undefined;
		}
		let frame;
		const giveUp = window.setTimeout(
			() => setShowDiff( true ),
			SWAP_WAIT_MS
		);
		const waitForBlocks = () => {
			if (
				blocks !== blocksAtSwitchRef.current &&
				areOnScreen( blocks )
			) {
				window.clearTimeout( giveUp );
				setShowDiff( true );
				return;
			}
			frame = window.requestAnimationFrame( waitForBlocks );
		};
		frame = window.requestAnimationFrame( waitForBlocks );
		return () => {
			window.clearTimeout( giveUp );
			window.cancelAnimationFrame( frame );
		};
	}, [ blocks, hasComparison, revisionId ] );

	usePrivateStyleOverride( {
		css: showDiff ? REVISION_DIFF_STYLES : '',
	} );
	usePrivateStyleOverride( {
		assets: showDiff ? REVISION_REMOVED_FILTER_SVG : '',
		__unstableType: 'svgs',
	} );

	return showDiff ? (
		<VisuallyHidden>
			{ DIFF_FORMAT_TYPES.map( ( { name, title, description } ) => (
				<span key={ name } id={ description }>
					{ title }
				</span>
			) ) }
		</VisuallyHidden>
	) : null;
}
