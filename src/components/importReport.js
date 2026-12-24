// The site's recent imports and the wording for what each one couldn't
// bring across. Reasons are shared by every import source; see
// `includes/Import/Report.php` for the shape.

import apiFetch from '@wordpress/api-fetch';
import { __, _n, sprintf } from '@wordpress/i18n';

import { kindLabels } from './notionSkippedSummary';

/**
 * GET /cortext/v1/imports — recent imports, newest first.
 *
 * @return {Promise<Array>} Imports.
 */
export function fetchImports() {
	return apiFetch( { path: '/cortext/v1/imports' } ).then(
		( response ) => response?.imports ?? []
	);
}

/**
 * Heading for one reason, with its count.
 *
 * @param {string} reason Reason key from the report.
 * @param {number} count  How many things it covers.
 * @return {string} Heading.
 */
export function reasonLabel( reason, count ) {
	let format;
	switch ( reason ) {
		case 'unsupported_block':
			/* translators: %d: number of Notion blocks with no match in Cortext */
			format = _n(
				'%d block Cortext doesn’t have yet',
				'%d blocks Cortext doesn’t have yet',
				count,
				'cortext'
			);
			break;
		case 'unreadable':
			/* translators: %d: number of Notion pages or blocks the import couldn't read */
			format = _n(
				'%d page or block that couldn’t be read',
				'%d pages or blocks that couldn’t be read',
				count,
				'cortext'
			);
			break;
		case 'link_not_imported':
			/* translators: %d: number of links that still point to Notion */
			format = _n(
				'%d link to a page that wasn’t imported',
				'%d links to pages that weren’t imported',
				count,
				'cortext'
			);
			break;
		case 'unsupported_property':
			/* translators: %d: number of Notion properties with no match in Cortext */
			format = _n(
				'%d property Cortext doesn’t have yet',
				'%d properties Cortext doesn’t have yet',
				count,
				'cortext'
			);
			break;
		case 'property_not_imported':
			/* translators: %d: number of Notion relations and rollups that couldn't be imported */
			format = _n(
				'%d property that couldn’t be imported',
				'%d properties that couldn’t be imported',
				count,
				'cortext'
			);
			break;
		case 'values_only':
			/* translators: %d: number of Notion formulas and rollups imported as the values Notion calculated */
			format = _n(
				'%d property imported as plain values',
				'%d properties imported as plain values',
				count,
				'cortext'
			);
			break;
		case 'save_failed':
			/* translators: %d: number of documents, or document contents, that couldn't be saved */
			format = _n(
				'Couldn’t save %d document',
				'Couldn’t save %d documents',
				count,
				'cortext'
			);
			break;
		case 'file_not_copied':
			/* translators: %d: number of icons, covers and files that couldn't be copied from Notion */
			format = _n(
				'%d file that couldn’t be copied',
				'%d files that couldn’t be copied',
				count,
				'cortext'
			);
			break;
		case 'relation_link_not_imported':
			/* translators: %d: number of links between documents, in relation properties, left out because the document they point to wasn't imported */
			format = _n(
				'%d link to a document that wasn’t imported',
				'%d links to documents that weren’t imported',
				count,
				'cortext'
			);
			break;
		case 'formatting_not_imported':
			/* translators: %d: number of values of text properties that had bold text, colors or links in Notion */
			format = _n(
				'%d text imported without its formatting or links',
				'%d texts imported without their formatting or links',
				count,
				'cortext'
			);
			break;
		case 'people_limit':
			/* translators: %d: number of documents with as many people in a property as Notion gives */
			format = _n(
				'%d document with 25 people in a property, the most Notion gives, so some may be missing',
				'%d documents with 25 people in a property, the most Notion gives, so some may be missing',
				count,
				'cortext'
			);
			break;
		case 'mention_as_text':
			/* translators: %d: number of mentions of dates and people that are now plain text */
			format = _n(
				'%d mention imported as plain text',
				'%d mentions imported as plain text',
				count,
				'cortext'
			);
			break;
		case 'status_groups_not_in_export':
			/* translators: %d: number of status properties whose groups, like "In progress", the export file doesn't include */
			format = _n(
				'%d status property without its groups, which the export file doesn’t include',
				'%d status properties without their groups, which the export file doesn’t include',
				count,
				'cortext'
			);
			break;
		case 'rows_not_in_export':
			/* translators: %d: number of pages the export file holds but doesn't list as rows of their collection */
			format = _n(
				'%d row template or hidden row that wasn’t imported',
				'%d row templates or hidden rows that weren’t imported',
				count,
				'cortext'
			);
			break;
		default:
			/* translators: %d: number of things an import couldn't bring across */
			format = _n(
				'%d thing that wasn’t imported',
				'%d things that weren’t imported',
				count,
				'cortext'
			);
	}
	return sprintf( format, count );
}

/**
 * What an export file didn't include, as the end of an import's status.
 *
 * @param {Array<Object>} skipped Reason groups from the report.
 * @return {string} Sentence, or an empty string.
 */
export function notInExportSummary( skipped ) {
	const labels = {
		views_not_in_export: __( 'views and filters', 'cortext' ),
		status_groups_not_in_export: __( 'status groups', 'cortext' ),
		rows_not_in_export: __( 'row templates or hidden rows', 'cortext' ),
	};
	const missing = Object.keys( labels ).filter( ( reason ) =>
		skipped.some( ( group ) => group.reason === reason )
	);
	return missing.length
		? sprintf(
				/* translators: %s: comma-separated list, like "views and filters, status groups" */
				__( 'Not imported: %s.', 'cortext' ),
				missing.map( ( reason ) => labels[ reason ] ).join( ', ' )
		  )
		: '';
}

/**
 * What a reason affected on one document: the names it carries, like
 * property names or the titles of documents that couldn't be saved, or
 * block counts.
 *
 * @param {string} reason   Reason key from the report.
 * @param {Object} document Document entry with `kinds` and `labels`.
 * @return {string} Detail line, or an empty string.
 */
export function documentDetail( reason, document ) {
	if ( reason === 'file_not_copied' ) {
		// Icons and covers by name, files in the content added up, and files
		// in properties by the property's name.
		const kinds = {};
		for ( const [ kind, count ] of Object.entries(
			document.kinds ?? {}
		) ) {
			if ( kind === 'files' ) {
				continue;
			}
			const key = kind === 'icon' || kind === 'cover' ? kind : 'media';
			kinds[ key ] = ( kinds[ key ] ?? 0 ) + count;
		}
		return [
			...kindLabels( kinds ),
			...quoted( document.labels ?? [] ),
		].join( ', ' );
	}
	// Each cause line names what it's about already.
	if (
		[ 'property_not_imported', 'values_only', 'save_failed' ].includes(
			reason
		) &&
		document.causes?.length
	) {
		return '';
	}
	if ( document.labels?.length ) {
		return quoted( document.labels ).join( ', ' );
	}
	if ( reason === 'link_not_imported' ) {
		const count = documentCount( document );
		return sprintf(
			/* translators: %d: number of links in a document that still point to Notion */
			_n( '%d link', '%d links', count, 'cortext' ),
			count
		);
	}
	if ( reason === 'mention_as_text' ) {
		const { date = 0, user = 0 } = document.kinds ?? {};
		return [
			date &&
				sprintf(
					/* translators: %d: number of dates mentioned in a document */
					_n( '%d date', '%d dates', date, 'cortext' ),
					date
				),
			user &&
				sprintf(
					/* translators: %d: number of mentions of people in a document */
					_n( '%d person', '%d people', user, 'cortext' ),
					user
				),
		]
			.filter( Boolean )
			.join( ', ' );
	}
	if ( reason === 'unsupported_block' || reason === 'unreadable' ) {
		return kindLabels( document.kinds ).join( ', ' );
	}
	return '';
}

/**
 * Names in quotes, like property names or document titles.
 *
 * @param {string[]} names Names.
 * @return {string[]} Quoted names.
 */
function quoted( names ) {
	return names.map( ( name ) =>
		sprintf(
			/* translators: %s: a property name or document title */
			__( '“%s”', 'cortext' ),
			name
		)
	);
}

/**
 * How many things a reason covers on one document.
 *
 * @param {Object} document Document entry with `kinds`.
 * @return {number} Count.
 */
export function documentCount( document ) {
	return Object.values( document.kinds ?? {} ).reduce(
		( sum, count ) => sum + count,
		0
	);
}

/**
 * A name in quotes, like a property name or document title.
 *
 * @param {string} name Name.
 * @return {string} Quoted name.
 */
export function quote( name ) {
	return quoted( [ name ] )[ 0 ];
}

/**
 * Name of a Notion rollup calculation Cortext can't do.
 *
 * @param {string} name Notion rollup function.
 * @return {string} Its name in Notion's menu, or the function id.
 */
export function rollupLabel( name ) {
	const labels = {
		checked: __( 'Checked', 'cortext' ),
		unchecked: __( 'Unchecked', 'cortext' ),
		percent_checked: __( 'Percent checked', 'cortext' ),
		percent_unchecked: __( 'Percent unchecked', 'cortext' ),
		count_per_group: __( 'Count per group', 'cortext' ),
		percent_per_group: __( 'Percent per group', 'cortext' ),
	};
	return labels[ name ] ?? name;
}

/**
 * Why Cortext can't calculate a Notion rollup itself, for a rollup imported
 * as the values Notion calculated.
 *
 * @param {string} cause  Cause from the report.
 * @param {string} detail What the cause refers to.
 * @return {string} The reason, as a sentence.
 */
export function rollupValuesWhy( cause, detail ) {
	switch ( cause ) {
		case 'rollup_relation_skipped':
			return sprintf(
				/* translators: %s: relation property name */
				__(
					'Cortext can’t calculate it without %s, the relation it rolls up.',
					'cortext'
				),
				quote( detail )
			);
		case 'rollup_target_not_imported':
			return sprintf(
				/* translators: %s: name of the property the rollup reads */
				__(
					'Cortext can’t calculate it without %s, the property it reads.',
					'cortext'
				),
				quote( detail )
			);
		case 'rollup_reads_title':
			return __(
				'Cortext can only count titles in a rollup for now.',
				'cortext'
			);
		case 'rollup_target_type':
			return sprintf(
				/* translators: %s: name of the property the rollup reads */
				__( 'Cortext can’t calculate it on %s.', 'cortext' ),
				quote( detail )
			);
		default:
			return sprintf(
				/* translators: %s: calculation name, like "Count per group" */
				__( 'Cortext can’t calculate “%s” yet.', 'cortext' ),
				rollupLabel( detail )
			);
	}
}

// Causes of a property imported as the values Notion calculated that
// several properties can share.
const VALUES_CAUSES = [ 'formula_static', 'values_only' ];

// Names a line lists before adding up the rest.
const NAMES_SHOWN = 3;

/**
 * Property names as one phrase, like "“A”, “B” and 2 more".
 *
 * @param {string[]} names Names, quoted.
 * @return {string} Phrase.
 */
function namesPhrase( names ) {
	if ( names.length === 1 ) {
		return names[ 0 ];
	}
	if ( names.length > NAMES_SHOWN ) {
		const more = names.length - NAMES_SHOWN;
		return sprintf(
			/* translators: 1: comma-separated property names, 2: how many more */
			_n( '%1$s and %2$d more', '%1$s and %2$d more', more, 'cortext' ),
			names.slice( 0, NAMES_SHOWN ).join( ', ' ),
			more
		);
	}
	return sprintf(
		/* translators: 1: comma-separated property names, 2: the last one */
		__( '%1$s and %2$s', 'cortext' ),
		names.slice( 0, -1 ).join( ', ' ),
		names[ names.length - 1 ]
	);
}

/**
 * The line for properties imported as the values Notion calculated.
 *
 * @param {string}   cause  `formula_static` or `values_only`.
 * @param {string[]} names  Property names.
 * @param {string}   detail What kept Cortext from running their formulas.
 * @return {Object} `{ text }`.
 */
function valuesCause( cause, names, detail ) {
	const phrase = namesPhrase( quoted( names ) );
	const count = names.length;
	if ( cause === 'formula_static' && detail ) {
		return {
			text: sprintf(
				/* translators: 1: formula property names, like "“Overdue”" or "“A”, “B” and 2 more", 2: why, as a sentence */
				_n(
					'%1$s was imported as the values Notion calculated. Cortext can’t run its formula: %2$s',
					'%1$s were imported as the values Notion calculated. Cortext can’t run their formulas: %2$s',
					count,
					'cortext'
				),
				phrase,
				detail
			),
		};
	}
	const format =
		cause === 'formula_static'
			? /* translators: %s: formula property names, like "“Overdue”" or "“A”, “B” and 2 more" */
			  _n(
					'%s was imported as the values Notion calculated: Cortext can’t run its formula yet.',
					'%s were imported as the values Notion calculated: Cortext can’t run their formulas yet.',
					count,
					'cortext'
			  )
			: /* translators: %s: formula or rollup property names, like "“Task count”" or "“A”, “B” and 2 more" */
			  _n(
					'%s was imported as the values Notion calculated: the export doesn’t say how to work them out.',
					'%s were imported as the values Notion calculated: the export doesn’t say how to work them out.',
					count,
					'cortext'
			  );
	return { text: sprintf( format, phrase ) };
}

/**
 * Why a property wasn't imported, or was imported as plain values.
 *
 * @param {string} cause  Cause from the report.
 * @param {string} name   The property, quoted.
 * @param {string} detail What the cause refers to.
 * @return {Object} `{ text, action }`.
 */
function propertyCause( cause, name, detail ) {
	switch ( cause ) {
		case 'relation_target_not_imported':
			return detail
				? {
						text: sprintf(
							/* translators: 1: property name, 2: collection name */
							__(
								'%1$s wasn’t imported: it links to %2$s, which wasn’t part of this import.',
								'cortext'
							),
							name,
							detail
						),
						action: sprintf(
							/* translators: %s: collection name */
							__(
								'Import %s too, then import this again.',
								'cortext'
							),
							detail
						),
				  }
				: {
						text: sprintf(
							/* translators: %s: property name */
							__(
								'%s wasn’t imported: it links to a collection that wasn’t part of this import.',
								'cortext'
							),
							name
						),
						action: __(
							'Import that collection too, then import this again.',
							'cortext'
						),
				  };
		case 'relation_target_unavailable':
			return {
				text: sprintf(
					/* translators: 1: property name, 2: collection name */
					__(
						'%1$s wasn’t imported: it links to %2$s, which can’t take new links right now.',
						'cortext'
					),
					name,
					detail
				),
				action: sprintf(
					/* translators: %s: collection name */
					__(
						'Check that %s isn’t archived, locked or still importing, then import this again.',
						'cortext'
					),
					detail
				),
			};
		case 'rollup_relation_skipped':
			return {
				text: sprintf(
					/* translators: 1: rollup property name, 2: relation property name */
					__(
						'%1$s wasn’t imported: it rolls up %2$s, which wasn’t imported.',
						'cortext'
					),
					name,
					quote( detail )
				),
			};
		case 'rollup_target_not_imported':
			return {
				text: sprintf(
					/* translators: 1: rollup property name, 2: name of the property it reads */
					__(
						'%1$s wasn’t imported: it reads %2$s, which wasn’t imported.',
						'cortext'
					),
					name,
					quote( detail )
				),
			};
		case 'rollup_reads_title':
			return {
				text: sprintf(
					/* translators: %s: rollup property name */
					__(
						'%s wasn’t imported: Cortext can only count titles in a rollup for now.',
						'cortext'
					),
					name
				),
			};
		case 'rollup_target_type':
			return {
				text: sprintf(
					/* translators: 1: rollup property name, 2: name of the property it reads */
					__(
						'%1$s wasn’t imported: Cortext can’t calculate it on %2$s.',
						'cortext'
					),
					name,
					quote( detail )
				),
			};
		case 'rollup_unsupported':
			return {
				text: sprintf(
					/* translators: 1: rollup property name, 2: calculation name, like "Percent checked" */
					__(
						'%1$s wasn’t imported: Cortext can’t calculate “%2$s” yet.',
						'cortext'
					),
					name,
					rollupLabel( detail )
				),
			};
		default:
			return {
				text: sprintf(
					/* translators: %s: property name */
					__( '%s wasn’t imported.', 'cortext' ),
					name
				),
			};
	}
}

/**
 * What to do about something that may work on a second try.
 *
 * @param {number} count How many things it's about.
 * @return {string} The action.
 */
function tryAgain( count = 1 ) {
	return _n(
		'Import again to give it another try.',
		'Import again to give them another try.',
		count,
		'cortext'
	);
}

/**
 * Why something on a document wasn't imported, and what to do about
 * it, for every cause but a property's.
 *
 * @param {string}   cause  Cause from the report.
 * @param {string[]} names  What it happened to, quoted, if anything.
 * @param {string}   detail What the cause refers to.
 * @param {number}   count  How many things the reason covers on the document.
 * @return {Object|null} `{ text, action? }`, or null for a cause it has no
 *                       words for.
 */
function lossCause( cause, names, detail, count ) {
	switch ( cause ) {
		case 'not_shared':
			return {
				text: __(
					'Cortext can’t see it in Notion: it isn’t shared with your integration, or it was deleted.',
					'cortext'
				),
				action: __(
					'Share it with the integration in Notion, then import again.',
					'cortext'
				),
			};
		case 'no_access':
			return {
				text: __(
					'Notion didn’t let your integration read it.',
					'cortext'
				),
				action: __(
					'Check what the integration can do in Notion’s settings, then import again.',
					'cortext'
				),
			};
		case 'not_in_export':
			return {
				text: __( 'The export file doesn’t include it.', 'cortext' ),
				action: __(
					'Export again from Notion with subpages included, then import the new file.',
					'cortext'
				),
			};
		case 'file_expired':
			return {
				text: __(
					'The link Notion gave for the file ran out before it could be copied.',
					'cortext'
				),
				action: __( 'Import again for a fresh link.', 'cortext' ),
			};
		case 'file_too_large':
			return {
				text: detail
					? sprintf(
							/* translators: %s: largest upload the site accepts, like "8 MB" */
							_n(
								'It’s bigger than this site accepts (up to %s).',
								'They’re bigger than this site accepts (up to %s).',
								count,
								'cortext'
							),
							detail
					  )
					: _n(
							'It’s bigger than this site accepts.',
							'They’re bigger than this site accepts.',
							count,
							'cortext'
					  ),
			};
		case 'file_type_not_allowed':
			return {
				text: __(
					'This site doesn’t accept that kind of file.',
					'cortext'
				),
			};
		case 'file_not_in_export':
			return {
				text: _n(
					'The export file doesn’t include it.',
					'The export file doesn’t include them.',
					count,
					'cortext'
				),
				action: _n(
					'Connect to Notion and import it from there.',
					'Connect to Notion and import them from there.',
					count,
					'cortext'
				),
			};
		case 'file_damaged':
			return {
				text: _n(
					'Notion no longer has the file, or it’s damaged there.',
					'Notion no longer has the files, or they’re damaged there.',
					count,
					'cortext'
				),
				action: _n(
					'Upload it again in Notion, then import again.',
					'Upload them again in Notion, then import again.',
					count,
					'cortext'
				),
			};
		case 'file_failed':
			return {
				text: detail
					? sprintf(
							/* translators: %s: why the files couldn't be copied */
							_n(
								'Couldn’t copy it: %s',
								'Couldn’t copy them: %s',
								count,
								'cortext'
							),
							detail
					  )
					: _n(
							'Couldn’t copy it.',
							'Couldn’t copy them.',
							count,
							'cortext'
					  ),
				action: tryAgain( count ),
			};
		case 'save_error':
			if ( ! detail ) {
				return {
					text: __( 'Couldn’t save it.', 'cortext' ),
					action: tryAgain(),
				};
			}
			return {
				text: names.length
					? sprintf(
							/* translators: 1: comma-separated document titles, 2: why they couldn't be saved */
							__( 'Couldn’t save %1$s: %2$s', 'cortext' ),
							names.join( ', ' ),
							detail
					  )
					: sprintf(
							/* translators: %s: why it couldn't be saved */
							__( 'Couldn’t save it: %s', 'cortext' ),
							detail
					  ),
				action: tryAgain(),
			};
		case 'page_not_imported':
			return {
				text: _n(
					'It still leads to Notion: the page it links to wasn’t part of this import.',
					'They still lead to Notion: what they link to wasn’t part of this import.',
					count,
					'cortext'
				),
			};
		default:
			return null;
	}
}

/**
 * Why each thing on a document wasn't imported, and what to do about
 * it. Properties get a line each; everything else gets one line per cause.
 *
 * @param {string} reason   Reason key from the report.
 * @param {Object} document Document entry with `causes`.
 * @return {Array<Object>} Lines, each `{ text, action? }`.
 */
export function causeLines( reason, document ) {
	const causes = document.causes ?? [];
	if ( reason === 'property_not_imported' || reason === 'values_only' ) {
		// Properties imported as values for the same reason share a
		// line, so a collection full of formulas doesn't repeat it.
		const shared = new Map();
		const lines = [];
		for ( const { cause, label, detail = '' } of causes ) {
			if ( ! VALUES_CAUSES.includes( cause ) ) {
				lines.push(
					reason === 'values_only'
						? {
								text: sprintf(
									/* translators: 1: rollup property name, 2: why, as a sentence */
									__(
										'%1$s was imported as the values Notion calculated: %2$s',
										'cortext'
									),
									quote( label ?? '' ),
									rollupValuesWhy( cause, detail )
								),
						  }
						: propertyCause( cause, quote( label ?? '' ), detail )
				);
				continue;
			}
			const key = `${ cause }\n${ detail }`;
			if ( ! shared.has( key ) ) {
				shared.set( key, { cause, detail, names: [] } );
				lines.push( key );
			}
			shared.get( key ).names.push( label ?? '' );
		}
		return lines.map( ( line ) => {
			if ( typeof line !== 'string' ) {
				return line;
			}
			const { cause, detail, names } = shared.get( line );
			return valuesCause( cause, names, detail );
		} );
	}

	const groups = new Map();
	for ( const { cause, label, detail = '' } of causes ) {
		// A link's detail is the page it links to, which the line doesn't
		// name.
		const key =
			cause === 'page_not_imported' ? cause : `${ cause }\n${ detail }`;
		const group = groups.get( key ) ?? { cause, detail, names: [] };
		if ( label && ! group.names.includes( label ) ) {
			group.names.push( label );
		}
		groups.set( key, group );
	}
	return [ ...groups.values() ].flatMap(
		( { cause, detail, names } ) =>
			lossCause(
				cause,
				quoted( names ),
				detail,
				// A count only fits a line that covers everything on the
				// document.
				groups.size === 1 ? documentCount( document ) : 1
			) ?? []
	);
}
