import { privateApis as blockEditorPrivateApis } from '@wordpress/block-editor';
import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { unlock } from '../lock-unlock';

const { usePrivateStyleOverride = () => {} } = blockEditorPrivateApis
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

const REVISION_DIFF_STYLES = `
	.is-revision-added {
		box-shadow: inset 0 0 0 9999px color-mix(in srgb, currentColor 5%, #00a32a 15%), 0 0 0 4px color-mix(in srgb, currentColor 5%, #00a32a 15%);
	}
	.is-revision-removed,
	.revision-diff-removed {
		text-decoration: line-through;
		filter: url(#revision-removed-filter);
	}
	.is-revision-modified {
		outline: 2px solid color-mix(in srgb, currentColor 30%, #dba617 70%) !important;
		outline-offset: 2px;
	}
	/* Property rows sit flush against each other, where outlines would
	   overlap: a changed one gets a tint instead. */
	.cortext-row-detail__property.is-revision-modified {
		outline: none !important;
		border-radius: 4px;
		background: color-mix(in srgb, currentColor 5%, #dba617 15%);
	}
	.revision-diff-added {
		background-color: color-mix(in srgb, currentColor 5%, #00a32a 15%);
		text-decoration: none;
	}
	.revision-diff-format-added {
		text-decoration: underline wavy color-mix(in srgb, currentColor 30%, #00a32a 70%);
		text-decoration-thickness: 2px;
	}
	.revision-diff-format-removed {
		text-decoration: underline wavy color-mix(in srgb, currentColor 20%, #d63638 80%);
		text-decoration-thickness: 2px;
	}
	.revision-diff-format-changed {
		text-decoration: underline wavy color-mix(in srgb, currentColor 30%, #dba617 70%);
		text-decoration-thickness: 2px;
	}
`;

const DIFF_FORMAT_TYPES = [
	{
		name: 'revision/diff-removed',
		title: __( 'Removed', 'cortext' ),
		tagName: 'del',
		className: 'revision-diff-removed',
	},
	{
		name: 'revision/diff-added',
		title: __( 'Added', 'cortext' ),
		tagName: 'ins',
		className: 'revision-diff-added',
	},
	{
		name: 'revision/diff-format-added',
		title: __( 'Format added', 'cortext' ),
		tagName: 'span',
		className: 'revision-diff-format-added',
	},
	{
		name: 'revision/diff-format-removed',
		title: __( 'Format removed', 'cortext' ),
		tagName: 'span',
		className: 'revision-diff-format-removed',
	},
	{
		name: 'revision/diff-format-changed',
		title: __( 'Format changed', 'cortext' ),
		tagName: 'span',
		className: 'revision-diff-format-changed',
	},
];

function registerDiffFormatTypes() {
	const richText = globalThis?.wp?.richText;
	if ( ! richText?.registerFormatType ) {
		return;
	}
	DIFF_FORMAT_TYPES.forEach( ( formatType ) => {
		richText.registerFormatType( formatType.name, {
			...formatType,
			attributes: { title: 'title' },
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
	const hasComparison = useSelect( ( select ) => {
		const editor = unlock( select( editorStore ) );
		return Boolean(
			editor.isShowingRevisionDiff?.() && editor.getPreviousRevision?.()
		);
	}, [] );
	// The editor swaps the previewed blocks a frame after the selection
	// changes, so turning the highlights on right away would paint the old
	// blocks' marks for that frame. They turn off at once.
	const [ showDiff, setShowDiff ] = useState( false );
	useEffect( () => {
		if ( ! hasComparison ) {
			setShowDiff( false );
			return undefined;
		}
		let second;
		const first = window.requestAnimationFrame( () => {
			second = window.requestAnimationFrame( () => setShowDiff( true ) );
		} );
		return () => {
			window.cancelAnimationFrame( first );
			window.cancelAnimationFrame( second );
		};
	}, [ hasComparison ] );

	usePrivateStyleOverride( {
		css: showDiff ? REVISION_DIFF_STYLES : '',
	} );
	usePrivateStyleOverride( {
		assets: showDiff ? REVISION_REMOVED_FILTER_SVG : '',
		__unstableType: 'svgs',
	} );

	return null;
}
