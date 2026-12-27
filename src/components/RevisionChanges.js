import { Button } from '@wordpress/components';
import { useEntityRecord } from '@wordpress/core-data';
import { useState } from '@wordpress/element';
import { __, sprintf, _n } from '@wordpress/i18n';

import DocumentIcon from './DocumentIcon';
import { formatDisplay } from './EditableCell';
import { useDocumentPropertiesContext } from './DocumentPropertiesContext';
import { changedProperties } from './revisionPropertyChanges';
import { carriesRevisionMeta } from '../hooks/revisionProperties';
import { titleLabelIn } from '../documents/titleProperty';
import { rowDetailDisplayFieldType, usesHydratedValue } from './rowDetailUtils';
import {
	revisionFeaturedMedia,
	revisionFeaturedMediaChanged,
	revisionIconChanged,
	revisionMetaValue,
	useRevisionedDocumentIdentity,
} from '../hooks/useRevisions';
import { placeCoordsKey } from '../utils/place';

const SHOWN_LIMIT = 5;

function propertyDisplay( field, meta ) {
	return formatDisplay(
		meta?.[ field.id ] ?? null,
		rowDetailDisplayFieldType( field ),
		{
			elements: field.cortextElements ?? field.elements ?? [],
			format: field.cortextFormat,
			coords: meta?.[ placeCoordsKey( field.id ) ],
		}
	);
}

/**
 * A property's change, ready to show: its value before and after, or only
 * that it changed for relations, files and people, whose stored IDs mean
 * nothing to a reader.
 *
 * @param {Object}  field      Property field.
 * @param {?Object} beforeMeta Meta holding the earlier value.
 * @param {?Object} afterMeta  Meta holding the later value.
 * @return {Object} `{ before, after }` or `{ note }`.
 */
function propertyChange( field, beforeMeta, afterMeta ) {
	if ( usesHydratedValue( field ) ) {
		return { note: __( 'Changed', 'cortext' ) };
	}
	return {
		before: propertyDisplay( field, beforeMeta ),
		after: propertyDisplay( field, afterMeta ),
	};
}

/**
 * What a revision changed against the one before it, as lines to list:
 * title, icon, cover and each property. The canvas shows the text changes.
 *
 * @param {Object} args
 * @param {Object} args.current  The revision.
 * @param {Object} args.previous The revision before it.
 * @param {Array}  args.fields   The document's property fields.
 * @return {Array} One entry per change.
 */
export function revisionChangeLines( { current, previous, fields } ) {
	const lines = [];
	const titleBefore = previous?.title?.raw ?? '';
	const titleAfter = current?.title?.raw ?? '';
	if ( titleBefore !== titleAfter ) {
		lines.push( {
			key: 'title',
			label: titleLabelIn( fields ),
			before: titleBefore,
			after: titleAfter,
		} );
	}
	if ( revisionIconChanged( current, previous ) ) {
		lines.push( {
			key: 'icon',
			kind: 'icon',
			label: __( 'Icon', 'cortext' ),
			before: revisionMetaValue( previous, 'cortext_document_icon', '' ),
			after: revisionMetaValue( current, 'cortext_document_icon', '' ),
		} );
	}
	if ( revisionFeaturedMediaChanged( current, previous ) ) {
		lines.push( {
			key: 'cover',
			kind: 'cover',
			label: __( 'Cover', 'cortext' ),
			before: revisionFeaturedMedia( previous, 0 ),
			after: revisionFeaturedMedia( current, 0 ),
		} );
	}
	// A revision saved before properties were kept, on either side, says
	// nothing about them.
	if ( carriesRevisionMeta( current ) && carriesRevisionMeta( previous ) ) {
		changedProperties( fields, previous?.meta, current?.meta ).forEach(
			( { field } ) =>
				lines.push( {
					key: field.id,
					label: field.label,
					...propertyChange( field, previous?.meta, current?.meta ),
				} )
		);
	}
	return lines;
}

function CoverThumbnail( { mediaId } ) {
	const { record: media } = useEntityRecord( 'root', 'media', mediaId );
	const src =
		media?.media_details?.sizes?.thumbnail?.source_url ??
		media?.source_url ??
		null;
	return (
		<span className="cortext-revision-changes__cover">
			{ src ? <img src={ src } alt="" /> : null }
		</span>
	);
}

function Empty() {
	return (
		<span className="cortext-revision-changes__empty">
			{ __( 'Empty', 'cortext' ) }
		</span>
	);
}

function LineValue( { kind, value } ) {
	if ( kind === 'icon' ) {
		return value ? (
			<span className="cortext-revision-changes__icon">
				<DocumentIcon icon={ value } size={ 14 } />
			</span>
		) : (
			<Empty />
		);
	}
	if ( kind === 'cover' ) {
		return value > 0 ? <CoverThumbnail mediaId={ value } /> : <Empty />;
	}
	if ( value === '' || value === null || value === undefined ) {
		return <Empty />;
	}
	return (
		<span
			className="cortext-revision-changes__text"
			title={ typeof value === 'string' ? value : undefined }
		>
			{ value }
		</span>
	);
}

function ChangeLine( { line } ) {
	return (
		<li className="cortext-revision-changes__line">
			<span className="cortext-revision-changes__label">
				{ line.label }
			</span>
			{ line.note ? (
				<span className="cortext-revision-changes__text">
					{ line.note }
				</span>
			) : (
				<>
					<del className="cortext-revision-changes__before">
						<LineValue kind={ line.kind } value={ line.before } />
					</del>
					<span
						className="cortext-revision-changes__arrow"
						aria-hidden="true"
					>
						→
					</span>
					<ins className="cortext-revision-changes__after">
						<LineValue kind={ line.kind } value={ line.after } />
					</ins>
				</>
			) }
		</li>
	);
}

// What the open revision changed, listed under it in History.
export default function RevisionChanges( { isOldest, postId, postType } ) {
	const properties = useDocumentPropertiesContext();
	const { currentRevision, previousRevision } = useRevisionedDocumentIdentity(
		{ postId, postType }
	);
	const [ showAll, setShowAll ] = useState( false );

	// The oldest version kept has nothing before it to compare against; the
	// ones before it were pruned. History lists no changes under the first.
	if ( isOldest ) {
		return (
			<p className="cortext-revision-changes__none">
				{ __( 'The oldest version kept.', 'cortext' ) }
			</p>
		);
	}
	// The one before it is still loading.
	if ( ! currentRevision || ! previousRevision ) {
		return null;
	}

	const lines = revisionChangeLines( {
		current: currentRevision,
		previous: previousRevision,
		fields: Array.isArray( properties?.fields ) ? properties.fields : [],
	} );
	if ( lines.length === 0 ) {
		// The text's changes are marked in the document, not listed here.
		const isTextChanged =
			( currentRevision.content?.raw ?? '' ) !==
			( previousRevision.content?.raw ?? '' );
		return (
			<p className="cortext-revision-changes__none">
				{ isTextChanged
					? __(
							'Text changes are highlighted in the document.',
							'cortext'
					  )
					: __( 'No changes to show.', 'cortext' ) }
			</p>
		);
	}
	const shown = showAll ? lines : lines.slice( 0, SHOWN_LIMIT );
	const hidden = lines.length - shown.length;

	return (
		<div className="cortext-revision-changes">
			<ul
				className="cortext-revision-changes__list"
				aria-label={ __( 'Changes in this version', 'cortext' ) }
			>
				{ shown.map( ( line ) => (
					<ChangeLine key={ line.key } line={ line } />
				) ) }
			</ul>
			{ hidden > 0 ? (
				<Button
					className="cortext-revision-changes__more"
					variant="link"
					onClick={ () => setShowAll( true ) }
				>
					{ sprintf(
						/* translators: %d: number of changes not listed yet. */
						_n(
							'%d more change',
							'%d more changes',
							hidden,
							'cortext'
						),
						hidden
					) }
				</Button>
			) : null }
		</div>
	);
}
