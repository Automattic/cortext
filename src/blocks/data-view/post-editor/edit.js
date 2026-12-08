import { __ } from '@wordpress/i18n';
import { InspectorControls, useBlockProps } from '@wordpress/block-editor';
import { Notice, PanelBody, Placeholder, Spinner } from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { lazy, Suspense } from '@wordpress/element';

import metadata from '../block.json';
import CollectionPicker from '../CollectionPicker';
import { DOCUMENT_POST_TYPE } from '../../../collections';

// The preview brings in DataViews, so it loads only once a block on the page
// has a collection, not on every editor screen.
const Preview = lazy( () =>
	import(
		/* webpackChunkName: "data-view-post-editor-preview" */ './Preview'
	)
);

// Visitors only see published collections, so the picker offers only those.
const PUBLISHED_COLLECTIONS = { status: 'publish' };

/**
 * Edit for `cortext/data-view` in the WordPress post and site editors. It
 * picks a published collection and previews what visitors will see: the
 * views the collection has in Cortext, which the page follows.
 *
 * @param {Object}   props               Block edit props.
 * @param {Object}   props.attributes    Block attributes.
 * @param {Function} props.setAttributes Attribute setter.
 */
export default function PostEditorEdit( { attributes, setAttributes } ) {
	const { collectionId } = attributes;
	const blockProps = useBlockProps();

	const status = useSelect(
		( select ) =>
			collectionId
				? select( coreStore ).getEntityRecord(
						'postType',
						DOCUMENT_POST_TYPE,
						collectionId
				  )?.status
				: undefined,
		[ collectionId ]
	);

	const picker = (
		<CollectionPicker
			selectedId={ collectionId }
			onSelect={ ( id ) => setAttributes( { collectionId: id } ) }
			query={ PUBLISHED_COLLECTIONS }
		/>
	);

	return (
		<div { ...blockProps }>
			<InspectorControls>
				<PanelBody title={ __( 'Collection', 'cortext' ) }>
					<p>
						{ __(
							'The page shows the views this collection has in Cortext.',
							'cortext'
						) }
					</p>
					{ picker }
				</PanelBody>
			</InspectorControls>
			{ ! collectionId && (
				<Placeholder
					icon={ metadata.icon }
					label={ __( 'Collection view', 'cortext' ) }
					instructions={ __(
						'Show a published collection on this page.',
						'cortext'
					) }
				>
					{ picker }
				</Placeholder>
			) }
			{ !! collectionId && status && status !== 'publish' && (
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'This collection is not published, so visitors will not see it.',
						'cortext'
					) }
				</Notice>
			) }
			{ !! collectionId && (
				<Suspense fallback={ <Spinner /> }>
					<Preview collectionId={ collectionId } />
				</Suspense>
			) }
		</div>
	);
}
