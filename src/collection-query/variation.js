/**
 * "Collection" variation of the Query Loop for the WordPress editor. It lists
 * the documents of one published collection with the theme's own blocks.
 * `CollectionQueryLoop` in PHP scopes the query, both for the page and for
 * the editor preview, which passes `cortextCollection` on to REST.
 */
import { InspectorControls } from '@wordpress/block-editor';
import { PanelBody } from '@wordpress/components';
import { createHigherOrderComponent } from '@wordpress/compose';
import { __ } from '@wordpress/i18n';

import CollectionPicker from '../blocks/data-view/CollectionPicker';
import { DOCUMENT_POST_TYPE } from '../collections';

export const VARIATION_NAME = 'cortext/collection';
export const QUERY_ARG = 'cortextCollection';

export const collectionVariation = {
	name: VARIATION_NAME,
	title: __( 'Collection', 'cortext' ),
	description: __(
		'Show the documents of a published collection.',
		'cortext'
	),
	icon: 'database',
	scope: [ 'inserter' ],
	isActive: [ 'namespace' ],
	attributes: {
		namespace: VARIATION_NAME,
		query: {
			perPage: 10,
			pages: 0,
			offset: 0,
			postType: DOCUMENT_POST_TYPE,
			order: 'desc',
			orderBy: 'date',
			inherit: false,
			[ QUERY_ARG ]: 0,
		},
	},
	// The post type is fixed and the collection has its own picker.
	allowedControls: [ 'order', 'search', 'offset', 'pages' ],
	innerBlocks: [
		[ 'core/post-template', {}, [ [ 'core/post-title' ] ] ],
		[
			'core/query-no-results',
			{},
			[
				[
					'core/paragraph',
					{ content: __( 'Nothing here yet.', 'cortext' ) },
				],
			],
		],
	],
};

// Published collections only: the query lists nothing for the others.
const PUBLISHED_COLLECTIONS = { status: 'publish' };

function CollectionPanel( { attributes, setAttributes } ) {
	const { query } = attributes;

	return (
		<InspectorControls>
			<PanelBody title={ __( 'Collection', 'cortext' ) }>
				<CollectionPicker
					selectedId={ query?.[ QUERY_ARG ] || '' }
					onSelect={ ( id ) =>
						setAttributes( {
							query: { ...query, [ QUERY_ARG ]: id },
						} )
					}
					query={ PUBLISHED_COLLECTIONS }
				/>
			</PanelBody>
		</InspectorControls>
	);
}

export const withCollectionPicker = createHigherOrderComponent(
	( BlockEdit ) =>
		function CollectionQueryEdit( props ) {
			if (
				props.name !== 'core/query' ||
				props.attributes?.namespace !== VARIATION_NAME
			) {
				return <BlockEdit { ...props } />;
			}
			return (
				<>
					<BlockEdit { ...props } />
					<CollectionPanel { ...props } />
				</>
			);
		},
	'withCollectionPicker'
);
