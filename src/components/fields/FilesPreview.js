import { __, _n, sprintf } from '@wordpress/i18n';
import { Icon, file as fileIcon } from '@wordpress/icons';

import './FilesPreview.scss';

import {
	filesFieldIdFromPreview,
	filesPreviewFieldId,
} from './filesPreviewIds';

const DEFAULT_MAX_VISIBLE = 3;

// Drops entries that aren't hydrated attachments, so callers can pass a
// row value straight through.
export function filesFromValue( value ) {
	if ( ! Array.isArray( value ) ) {
		return [];
	}
	return value.filter(
		( entry ) => entry && typeof entry === 'object' && entry.id
	);
}

// Builds the files field shape the server returns from a wp.media
// attachment, so picks render before the save response arrives.
export function fileFromAttachment( attachment ) {
	// wp.media lists `sizes` for images and for files with a generated
	// preview, such as PDFs.
	const sizes = attachment?.sizes;
	const fallback = attachment?.type === 'image' ? attachment.url ?? '' : '';
	return {
		id: attachment.id,
		url: attachment.url ?? '',
		thumbnail: sizes?.thumbnail?.url ?? sizes?.full?.url ?? fallback,
		preview:
			attachment?.type === 'image'
				? sizes?.large?.url ?? attachment.url ?? ''
				: '',
		filename: attachment.filename ?? attachment.title ?? '',
		mime: attachment.mime ?? '',
		alt: attachment.alt ?? '',
	};
}

// DataViews drops custom field props, so the render reads the files
// property back from the preview field's own id.
function FilesCardPreview( { item, field } ) {
	const filesFieldId = filesFieldIdFromPreview( field.id );
	// PDFs can have a thumbnail too, but the card shows images only.
	const image = filesFromValue( item?.meta?.[ filesFieldId ] ).find(
		( file ) => file.mime?.startsWith( 'image/' )
	);
	if ( ! image ) {
		return null;
	}
	return (
		<img
			className="cortext-data-view__cover-image"
			src={ image.preview || image.url }
			alt={ image.alt ?? '' }
			loading="lazy"
			decoding="async"
		/>
	);
}

// A gallery card preview that shows the first image of a files property.
// Its label differs from the property's, because the view options list the
// preview and the property as separate rows.
export function filesPreviewField( { id, label } ) {
	return {
		id: filesPreviewFieldId( id ),
		type: 'media',
		label: sprintf(
			/* translators: %s: files property name. */
			__( '%s preview', 'cortext' ),
			label
		),
		enableSorting: false,
		enableGlobalSearch: false,
		editable: false,
		filterBy: false,
		render: FilesCardPreview,
	};
}

export function FileTile( { file } ) {
	if ( file.thumbnail ) {
		return (
			<img
				className="cortext-files__thumbnail"
				src={ file.thumbnail }
				alt={ file.alt || file.filename }
				title={ file.filename }
				loading="lazy"
				decoding="async"
			/>
		);
	}
	return (
		<span className="cortext-files__file" title={ file.filename }>
			<Icon className="cortext-files__file-icon" icon={ fileIcon } />
			<span className="cortext-files__filename">{ file.filename }</span>
		</span>
	);
}

// Read-only strip of attachments for cells, cards and the public view.
// `linked` opens each file in a new tab; editor cells leave it off so a
// click opens the editor instead.
export default function FilesPreview( {
	files,
	linked = false,
	maxVisible = DEFAULT_MAX_VISIBLE,
} ) {
	const visible = files.slice( 0, maxVisible );
	const overflowCount = files.length - visible.length;
	return (
		<span className="cortext-files">
			{ visible.map( ( file ) =>
				linked ? (
					<a
						key={ file.id }
						className="cortext-files__link"
						href={ file.url }
						target="_blank"
						rel="noreferrer"
					>
						<FileTile file={ file } />
					</a>
				) : (
					<FileTile key={ file.id } file={ file } />
				)
			) }
			{ overflowCount > 0 ? (
				<span
					className="cortext-files__more"
					aria-label={ sprintf(
						/* translators: %d: number of hidden files */
						_n(
							'%d more file',
							'%d more files',
							overflowCount,
							'cortext'
						),
						overflowCount
					) }
				>
					{ sprintf(
						/* translators: %d: number of hidden files */
						__( '+%d', 'cortext' ),
						overflowCount
					) }
				</span>
			) : null }
		</span>
	);
}
