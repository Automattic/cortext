import { __, _n, sprintf } from '@wordpress/i18n';

/**
 * Wording for a Notion block type an import is likely to skip, or null for
 * types that get added up as "other blocks". `media` counts the files that
 * couldn't be copied into the media library.
 *
 * @param {string} type  Notion block type, `icon`, `cover`, or `media` for
 *                       other files.
 * @param {number} count How many were skipped.
 * @return {string|null} Label with the count filled in.
 */
function label( type, count ) {
	let format;
	switch ( type ) {
		case 'page':
			/* translators: %d: number of Notion pages that couldn't be read */
			format = _n(
				'%d page that couldn’t be read',
				'%d pages that couldn’t be read',
				count,
				'cortext'
			);
			break;
		case 'child_page':
			/* translators: %d: number of Notion child pages */
			format = _n( '%d child page', '%d child pages', count, 'cortext' );
			break;
		case 'child_database':
			/* translators: %d: number of Notion inline collections */
			format = _n( '%d collection', '%d collections', count, 'cortext' );
			break;
		case 'synced_block':
			/* translators: %d: number of synced blocks */
			format = _n(
				'%d synced block',
				'%d synced blocks',
				count,
				'cortext'
			);
			break;
		case 'icon':
			/* translators: %d: number of page, callout and tab icons that couldn't be brought over */
			format = _n( '%d icon', '%d icons', count, 'cortext' );
			break;
		case 'cover':
			/* translators: %d: number of page covers that couldn't be copied */
			format = _n( '%d cover', '%d covers', count, 'cortext' );
			break;
		case 'media':
			/* translators: %d: number of images and files that couldn't be copied from Notion */
			format = _n(
				'%d file that couldn’t be copied',
				'%d files that couldn’t be copied',
				count,
				'cortext'
			);
			break;
		default:
			return null;
	}
	return sprintf( format, count );
}

/**
 * Block counts as a list of labels, like "2 child pages", with types that have
 * no label added up as "N other blocks" at the end.
 *
 * @param {Object<string,number>} kinds Counts keyed by Notion block type.
 * @return {string[]} Labels.
 */
export function kindLabels( kinds ) {
	const parts = [];
	let other = 0;
	for ( const [ type, count ] of Object.entries( kinds ?? {} ) ) {
		if ( ! count ) {
			continue;
		}
		const part = label( type, count );
		if ( part ) {
			parts.push( part );
		} else {
			other += count;
		}
	}
	if ( other ) {
		parts.push(
			sprintf(
				/* translators: %d: number of blocks of other kinds */
				_n( '%d other block', '%d other blocks', other, 'cortext' ),
				other
			)
		);
	}
	return parts;
}

/**
 * Name of a kind of Notion view Cortext doesn't have.
 *
 * @param {string} type Notion view type.
 * @return {string} Its name, or the type.
 */
function viewTypeLabel( type ) {
	const labels = {
		calendar: __( 'calendar', 'cortext' ),
		timeline: __( 'timeline', 'cortext' ),
		chart: __( 'chart', 'cortext' ),
		map: __( 'map', 'cortext' ),
		form: __( 'form', 'cortext' ),
		dashboard: __( 'dashboard', 'cortext' ),
	};
	return labels[ type ] ?? type;
}

/**
 * One line for a note about a Notion view.
 *
 * @param {string} reason Why the note was made.
 * @param {string} name   The view, as the line names it.
 * @param {string} detail What the reason refers to.
 * @return {string} The line.
 */
function viewNoteLine( reason, name, detail ) {
	switch ( reason ) {
		case 'view_layout':
			return sprintf(
				/* translators: 1: view name, 2: kind of view, like "calendar" */
				__(
					'%1$s is a %2$s, which Cortext doesn’t have yet, so it was imported as a table.',
					'cortext'
				),
				name,
				viewTypeLabel( detail )
			);
		case 'view_calendar_date':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s is a calendar by a date that wasn’t imported, so it was imported as a table.',
					'cortext'
				),
				name
			);
		case 'view_timeline_date':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s is a timeline by a date that wasn’t imported, so it was imported as a table.',
					'cortext'
				),
				name
			);
		case 'view_timeline_end':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s ends its bars on a date that wasn’t imported, so each bar ends on its start’s own end.',
					'cortext'
				),
				name
			);
		case 'view_weekends':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s shows weekends, which it hid in Notion: Cortext’s calendar always shows them.',
					'cortext'
				),
				name
			);
		case 'view_group':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its groups: Cortext can’t group by that property.',
					'cortext'
				),
				name
			);
		case 'view_column_order':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported with its columns in the order of the property’s options.',
					'cortext'
				),
				name
			);
		case 'view_subgroup':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its subgroups: Cortext groups by one property.',
					'cortext'
				),
				name
			);
		case 'view_cover':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s shows each row’s cover on its cards, instead of the image Notion shows.',
					'cortext'
				),
				name
			);
		case 'view_sort':
			return sprintf(
				/* translators: 1: view name, 2: comma-separated property names */
				__( '%1$s was imported without sorting by %2$s.', 'cortext' ),
				name,
				detail
			);
		case 'view_filter':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its filter, so it shows every row: Cortext can’t filter the same way yet.',
					'cortext'
				),
				name
			);
		default:
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s wasn’t imported: Cortext imports the first view of each database.',
					'cortext'
				),
				name
			);
	}
}

/**
 * One line per Notion view an import couldn't bring across as it was,
 * saying why, and one when people came in by name only. What properties
 * left out is in the import's report.
 *
 * @param {Array<Object>} notes           Notes from the import, each
 *                                        `{ property, collection?,
 *                                        collection_id?, reason, detail? }`,
 *                                        where `property` is the view name.
 * @param {boolean}       nameCollections Whether to say which collection each
 *                                        view belongs to, for an import that
 *                                        brought in several.
 * @return {string[]} The lines, in the order of the notes; the views a
 *                    database left out share one line.
 */
export function notesSummary( notes, nameCollections = false ) {
	// Every view after the first is left out, so a database with many views
	// gets one line for them all rather than one each.
	const skippedViews = new Map();
	for ( const note of notes ?? [] ) {
		if ( note.reason === 'view_not_imported' ) {
			const key = note.collection_id;
			skippedViews.set( key, ( skippedViews.get( key ) ?? 0 ) + 1 );
		}
	}
	const grouped = new Set();

	return ( notes ?? [] ).flatMap(
		( {
			property,
			collection,
			collection_id: collectionId,
			reason,
			detail,
		} ) => {
			const viewCount =
				reason === 'view_not_imported'
					? skippedViews.get( collectionId )
					: 0;
			if ( viewCount > 1 ) {
				if ( grouped.has( collectionId ) ) {
					return [];
				}
				grouped.add( collectionId );
				return nameCollections && collection
					? sprintf(
							/* translators: 1: number of views, 2: collection name */
							_n(
								'%1$d other view of %2$s wasn’t imported: Cortext imports the first view of each database.',
								'%1$d other views of %2$s weren’t imported: Cortext imports the first view of each database.',
								viewCount,
								'cortext'
							),
							viewCount,
							collection
					  )
					: sprintf(
							/* translators: %d: number of views */
							_n(
								'%d other view wasn’t imported: Cortext imports the first view of each database.',
								'%d other views weren’t imported: Cortext imports the first view of each database.',
								viewCount,
								'cortext'
							),
							viewCount
					  );
			}
			if ( reason === 'people_by_name' ) {
				return __(
					'Notion didn’t share some people’s emails, so they were matched by name: to the one member with that exact name, or as a guest when there isn’t one.',
					'cortext'
				);
			}
			if ( reason === 'view_unreadable' ) {
				return nameCollections && collection
					? sprintf(
							/* translators: %s: collection name */
							__(
								'A view of %s wasn’t imported: Notion didn’t let Cortext read it.',
								'cortext'
							),
							collection
					  )
					: __(
							'A view wasn’t imported: Notion didn’t let Cortext read it.',
							'cortext'
					  );
			}
			if ( reason?.startsWith( 'view_' ) ) {
				const view = sprintf(
					/* translators: %s: view name */
					__( '“%s”', 'cortext' ),
					property
				);
				return viewNoteLine(
					reason,
					nameCollections && collection
						? sprintf(
								/* translators: 1: quoted view name, 2: collection name */
								__( '%1$s in %2$s', 'cortext' ),
								view,
								collection
						  )
						: view,
					detail
				);
			}
			return [];
		}
	);
}
