import {
	BlockPreview,
	privateApis as blockEditorPrivateApis,
} from '@wordpress/block-editor';
import { createBlock } from '@wordpress/blocks';
import { useEffect, useMemo, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import Chip from '../fields/Chip';
import { mirrorDesignTokens } from '../AppearanceProvider';
import useAppearance, { applyAppearance } from '../../hooks/useAppearance';
import { unlock } from '../../lock-unlock';
import { followPaletteCss } from '../../theming/paletteStyle';

// The public provider drops the theme and layout settings the preview needs
// to match the canvas.
const { ExperimentalBlockEditorProvider } = unlock( blockEditorPrivateApis );
const NO_BLOCKS = [];

// Something of every kind a palette or style touches: titles, text and a
// link, a quote, a callout, a list, code and a button.
function sampleBlocks() {
	return [
		createBlock( 'core/heading', {
			level: 1,
			content: __( 'Field notes', 'cortext' ),
		} ),
		createBlock( 'core/paragraph', {
			content: __(
				'A page to try palettes and styles on. It has a little of everything a document can hold, like <a href="#sample">a link</a>, <strong>bold words</strong> and <code>inline code</code>.',
				'cortext'
			),
		} ),
		createBlock( 'core/heading', {
			level: 2,
			content: __( 'What we learned', 'cortext' ),
		} ),
		createBlock( 'core/list', {}, [
			createBlock( 'core/list-item', {
				content: __(
					'Collections keep related documents together.',
					'cortext'
				),
			} ),
			createBlock( 'core/list-item', {
				content: __( 'Properties hold the details.', 'cortext' ),
			} ),
		] ),
		createBlock(
			'cortext/callout',
			{
				icon: { type: 'emoji', value: '💡' },
				backgroundColor: 'blue-tint',
			},
			[
				createBlock( 'core/paragraph', {
					content: __(
						'Callouts catch the eye without shouting.',
						'cortext'
					),
				} ),
			]
		),
		createBlock( 'core/quote', {}, [
			createBlock( 'core/paragraph', {
				content: __( 'Write it down, then find it again.', 'cortext' ),
			} ),
		] ),
		createBlock( 'core/code', {
			content: 'const palette = "yours";',
		} ),
		createBlock( 'core/buttons', {}, [
			createBlock( 'core/button', {
				text: __( 'Read more', 'cortext' ),
			} ),
		] ),
	];
}

const SAMPLE_ROWS = [
	{
		title: __( 'Draft the plan', 'cortext' ),
		status: [ __( 'Doing', 'cortext' ), 'yellow' ],
		tag: [ __( 'Ideas', 'cortext' ), 'purple' ],
	},
	{
		title: __( 'Review the notes', 'cortext' ),
		status: [ __( 'Done', 'cortext' ), 'green' ],
		tag: [ __( 'Team', 'cortext' ), 'blue' ],
	},
	{
		title: __( 'Fix the broken link', 'cortext' ),
		status: [ __( 'Blocked', 'cortext' ), 'red' ],
		tag: [ __( 'Site', 'cortext' ), 'orange' ],
	},
];

// A small collection, drawn with the same table and chip styles the real
// ones use.
function SampleCollection() {
	return (
		<table className="dataviews-view-table cortext-appearance-sample__table">
			<thead>
				<tr>
					<th>{ __( 'Title', 'cortext' ) }</th>
					<th>{ __( 'Status', 'cortext' ) }</th>
					<th>{ __( 'Tags', 'cortext' ) }</th>
				</tr>
			</thead>
			<tbody>
				{ SAMPLE_ROWS.map( ( row ) => (
					<tr key={ row.title }>
						<td>{ row.title }</td>
						<td>
							<Chip
								label={ row.status[ 0 ] }
								color={ row.status[ 1 ] }
							/>
						</td>
						<td>
							<Chip
								label={ row.tag[ 0 ] }
								color={ row.tag[ 1 ] }
							/>
						</td>
					</tr>
				) ) }
			</tbody>
		</table>
	);
}

// The preview renders in an iframe of its own; give it what the canvas
// iframe gets: the stamp, the design tokens and palettes made this session.
function useStampPreviewFrame( containerRef ) {
	const {
		shown: { palette, scheme, style },
	} = useAppearance();
	const [ frameDocument, setFrameDocument ] = useState( null );

	useEffect( () => {
		const container = containerRef.current;
		if ( ! container ) {
			return undefined;
		}
		const find = () => {
			const frame = container.querySelector( 'iframe' );
			const doc = frame?.contentDocument;
			if ( doc?.documentElement && doc.head ) {
				setFrameDocument( doc );
			}
		};
		find();
		const observer = new window.MutationObserver( find );
		observer.observe( container, { childList: true, subtree: true } );
		container.addEventListener( 'load', find, true );
		return () => {
			observer.disconnect();
			container.removeEventListener( 'load', find, true );
		};
	}, [ containerRef ] );

	useEffect( () => {
		if ( ! frameDocument ) {
			return undefined;
		}
		const stopMirroring = mirrorDesignTokens( document, frameDocument );
		const stopFollowing = followPaletteCss( frameDocument );
		return () => {
			stopMirroring();
			stopFollowing();
		};
	}, [ frameDocument ] );

	useEffect( () => {
		if ( frameDocument ) {
			applyAppearance( frameDocument, { palette, scheme, style } );
		}
	}, [ frameDocument, palette, scheme, style ] );
}

export default function SamplePage() {
	const [ editor, setEditor ] = useState( null );
	const containerRef = useRef( null );
	useStampPreviewFrame( containerRef );

	useEffect( () => {
		let cancelled = false;
		// Loads the editor so Cortext's blocks and editor settings exist.
		import( /* webpackChunkName: "editor" */ '../initEditor' ).then(
			( module ) => ! cancelled && setEditor( module ),
			() => {}
		);
		return () => {
			cancelled = true;
		};
	}, [] );

	const blocks = useMemo(
		() => ( editor ? sampleBlocks() : NO_BLOCKS ),
		[ editor ]
	);
	const settings = useMemo(
		() =>
			editor
				? { ...editor.getEditorSettings(), isPreviewMode: true }
				: null,
		[ editor ]
	);

	return (
		<article
			className="cortext-appearance-sample"
			aria-label={ __( 'Sample document', 'cortext' ) }
		>
			<div
				ref={ containerRef }
				className="cortext-appearance-sample__content"
			>
				{ settings ? (
					<ExperimentalBlockEditorProvider
						value={ NO_BLOCKS }
						settings={ settings }
					>
						<BlockPreview blocks={ blocks } viewportWidth={ 760 } />
					</ExperimentalBlockEditorProvider>
				) : null }
			</div>
			<SampleCollection />
		</article>
	);
}
