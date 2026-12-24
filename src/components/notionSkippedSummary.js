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
		case 'database_template':
			/* translators: %d: number of Notion database templates */
			format = _n( '%d template', '%d templates', count, 'cortext' );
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
 * The line for a view that lost a way of grouping Cortext doesn't have.
 *
 * @param {string} name View name, as the line names it.
 * @param {string} way  Notion's `group_by`, like `week`.
 * @return {string} The line.
 */
function groupingLine( name, way ) {
	switch ( way ) {
		case 'week':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its groups: Cortext doesn’t group by week yet.',
					'cortext'
				),
				name
			);
		case 'month':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its groups: Cortext doesn’t group by month yet.',
					'cortext'
				),
				name
			);
		case 'year':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its groups: Cortext doesn’t group by year yet.',
					'cortext'
				),
				name
			);
		case 'relative':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its groups: Cortext doesn’t group by relative date yet.',
					'cortext'
				),
				name
			);
		case 'range':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its groups: Cortext doesn’t group numbers in ranges yet.',
					'cortext'
				),
				name
			);
		case 'group':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its groups: Cortext doesn’t group statuses by group yet.',
					'cortext'
				),
				name
			);
		case 'alphabet_prefix':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its groups: Cortext doesn’t group text by first letter yet.',
					'cortext'
				),
				name
			);
		default:
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s was imported without its groups: Cortext can’t group that way yet.',
					'cortext'
				),
				name
			);
	}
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
		case 'view_weekends':
			return sprintf(
				/* translators: %s: view name */
				__(
					'%s shows weekends, which it hid in Notion: Cortext’s calendar always shows them.',
					'cortext'
				),
				name
			);
		case 'view_group': {
			if ( ! detail ) {
				return sprintf(
					/* translators: %s: view name */
					__(
						'%s was imported without its groups: Cortext can’t group by that property.',
						'cortext'
					),
					name
				);
			}
			return groupingLine( name, detail );
		}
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
			// A dashboard shows no data source of its own. Imports before
			// every view came in noted the views after the first too.
			return detail === 'dashboard'
				? sprintf(
						/* translators: %s: view name */
						__(
							'%s is a dashboard, which Cortext doesn’t have yet, so it wasn’t imported.',
							'cortext'
						),
						name
				  )
				: sprintf(
						/* translators: %s: view name */
						__( '%s wasn’t imported.', 'cortext' ),
						name
				  );
	}
}

/**
 * One line for every view that lost settings Cortext doesn't have, however
 * many there are.
 *
 * @param {Array<Object>} notes Notes, each `{ property, detail }`, with the
 *                              settings in `detail`, separated by commas.
 * @return {string[]} The line, or nothing.
 */
function viewDetailsLine( notes ) {
	if ( ! notes.length ) {
		return [];
	}
	const labels = {
		wrap: __( 'wrapped text', 'cortext' ),
		frozen_columns: __( 'frozen columns', 'cortext' ),
		card_size: __( 'card size and layout', 'cortext' ),
		empty_groups: __( 'hidden empty groups', 'cortext' ),
		quick_filters: __( 'quick filters', 'cortext' ),
	};
	const lost = notes.flatMap( ( { detail = '' } ) => detail.split( ',' ) );
	const settings = Object.keys( labels )
		.filter( ( key ) => lost.includes( key ) )
		.map( ( key ) => labels[ key ] )
		.join( ', ' );
	return [
		notes.length === 1
			? sprintf(
					/* translators: 1: view name, 2: comma-separated settings, like "wrapped text, quick filters" */
					__(
						'“%1$s” was imported without some of its settings: %2$s.',
						'cortext'
					),
					notes[ 0 ].property,
					settings
			  )
			: sprintf(
					/* translators: 1: number of views, 2: comma-separated settings, like "wrapped text, quick filters" */
					_n(
						'%1$d view was imported without some of its settings: %2$s.',
						'%1$d views were imported without some of their settings: %2$s.',
						notes.length,
						'cortext'
					),
					notes.length,
					settings
			  ),
	];
}

/**
 * One line per Notion view an import couldn't bring across as it was,
 * saying why, one for all the views that only lost settings, and one when
 * people came in by name only. What properties left out is in the import's
 * report.
 *
 * @param {Array<Object>} notes           Notes from the import, each
 *                                        `{ property, collection?, reason,
 *                                        type?, detail? }`, where `property`
 *                                        is the view name and `type` its
 *                                        Notion type.
 * @param {boolean}       nameCollections Whether to say which collection each
 *                                        view belongs to, for an import that
 *                                        brought in several.
 * @return {string[]} The lines, in the order of the notes, with the
 *                    settings views lost at the end.
 */
export function notesSummary( notes, nameCollections = false ) {
	const isDetails = ( { reason } ) => reason === 'view_details';
	const all = notes ?? [];
	const lines = all
		.filter( ( note ) => ! isDetails( note ) )
		.flatMap( ( { property, collection, reason, type, detail } ) => {
			if ( reason === 'rows_limit' ) {
				return sprintf(
					/* translators: %s: collection name */
					__(
						'Documents past the first 10000 in %s weren’t imported: Notion doesn’t give more.',
						'cortext'
					),
					collection
				);
			}
			if ( reason === 'people_by_name' ) {
				return __(
					'Notion didn’t share some people’s emails, so they were matched by name: to the one member with that exact name, or as a guest when there isn’t one.',
					'cortext'
				);
			}
			if ( reason === 'sub_items_unclear' ) {
				return sprintf(
					/* translators: %s: collection name */
					__(
						'The sub-items of %s were imported as a relation: Cortext couldn’t tell which side is the parent.',
						'cortext'
					),
					collection
				);
			}
			if ( reason === 'sub_items_off' ) {
				return sprintf(
					/* translators: %s: collection name */
					__(
						'The sub-items of %s were imported as a relation: in Cortext, a document has one parent and nests up to 10 levels.',
						'cortext'
					),
					collection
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
					reason === 'view_not_imported' ? type : detail
				);
			}
			return [];
		} );
	return [ ...lines, ...viewDetailsLine( all.filter( isDetails ) ) ];
}
