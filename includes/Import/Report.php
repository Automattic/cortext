<?php
/**
 * What an import couldn't bring across, grouped by reason.
 *
 * Every importer records its losses here in the same shape, so the Import
 * screen can list them without knowing where they came from:
 *
 *     reason => array(
 *         'count'          => total across every document,
 *         'kinds'          => array( kind => total ),
 *         'documents'      => array( document id => array(
 *             'kinds'  => array( kind => count ),
 *             'labels' => string[], // optional, e.g. property names
 *             'causes' => array( array( // optional
 *                 'cause'  => what went wrong, see below,
 *                 'label'  => optional, what it happened to,
 *                 'detail' => optional, what the cause refers to,
 *             ) ),
 *         ) ),
 *     )
 *
 * The reason says why something was lost (`unsupported_block`,
 * `unreadable`, `link_not_imported`, `unsupported_property`,
 * `property_not_imported`, `date_not_used`, `values_only`, `save_failed`,
 * `file_not_copied`, `relation_link_not_imported`, `formatting_not_imported`,
 * `people_limit`, `mention_as_text`, `views_not_in_export`, `status_groups_not_in_export`,
 * `rows_not_in_export`) and the kind says what it was, in the source's own
 * terms (a block or property type). The document is where to go to fix it
 * by hand: the document that lost content, or the collection when the loss
 * belongs to it. A preview of an import, which has no documents yet, keys
 * its losses by the id the source gives the collection instead. Counts
 * stay exact; only the list of documents is capped, and whatever happened
 * past the cap is `count` minus what's listed.
 *
 * A cause narrows the reason down, so the Import screen can say what to do
 * about it. Reports saved before causes existed simply have none. Causes
 * and their detail:
 *
 * - `unreadable`: `not_shared` (the source couldn't find it, usually
 *   because it isn't shared with the integration), `no_access` (the
 *   integration isn't allowed to read it) and `not_in_export` (the export
 *   file doesn't include it).
 * - `file_not_copied`: `file_expired` (the link to the file ran out),
 *   `file_too_large` (detail: the site's upload limit, formatted),
 *   `file_type_not_allowed`, `file_not_in_export`, `file_damaged` (the
 *   source no longer has the file, or hands over something else in its
 *   place) and `file_failed` (detail: the error, when there is one).
 * - `save_failed`: `save_error` (detail: the error).
 * - `link_not_imported`: `page_not_imported` (detail: the linked page's id
 *   in the source).
 * - `property_not_imported` and `values_only`: the source's own reason,
 *   like `rollup_relation_skipped` (detail: the property it depends on, or
 *   the collection a relation links to). A relation whose collection is in
 *   Cortext but can't take links has `relation_target_unavailable`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import;

defined( 'ABSPATH' ) || exit;

final class Report {

	public const UNSUPPORTED_BLOCK     = 'unsupported_block';
	public const UNREADABLE            = 'unreadable';
	public const LINK_NOT_IMPORTED     = 'link_not_imported';
	public const UNSUPPORTED_PROPERTY  = 'unsupported_property';
	public const SAVE_FAILED           = 'save_failed';
	public const FILE_NOT_COPIED       = 'file_not_copied';
	public const PROPERTY_NOT_IMPORTED = 'property_not_imported';
	public const DATE_NOT_USED         = 'date_not_used';
	public const VALUES_ONLY           = 'values_only';

	public const RELATION_LINK_NOT_IMPORTED = 'relation_link_not_imported';
	public const FORMATTING_NOT_IMPORTED    = 'formatting_not_imported';
	public const PEOPLE_LIMIT               = 'people_limit';
	public const MENTION_AS_TEXT            = 'mention_as_text';

	public const VIEWS_NOT_IN_EXPORT         = 'views_not_in_export';
	public const STATUS_GROUPS_NOT_IN_EXPORT = 'status_groups_not_in_export';
	public const ROWS_NOT_IN_EXPORT          = 'rows_not_in_export';

	public const CAUSE_NOT_SHARED            = 'not_shared';
	public const CAUSE_NO_ACCESS             = 'no_access';
	public const CAUSE_NOT_IN_EXPORT         = 'not_in_export';
	public const CAUSE_FILE_EXPIRED          = 'file_expired';
	public const CAUSE_FILE_TOO_LARGE        = 'file_too_large';
	public const CAUSE_FILE_TYPE_NOT_ALLOWED = 'file_type_not_allowed';
	public const CAUSE_FILE_NOT_IN_EXPORT    = 'file_not_in_export';
	public const CAUSE_FILE_DAMAGED          = 'file_damaged';
	public const CAUSE_FILE_FAILED           = 'file_failed';
	public const CAUSE_SAVE_ERROR            = 'save_error';
	public const CAUSE_PAGE_NOT_IMPORTED     = 'page_not_imported';

	/**
	 * Documents listed per reason. Bigger imports still count everything.
	 */
	public const MAX_DOCUMENTS = 50;

	/**
	 * Labels, and causes, kept per document and reason.
	 */
	private const MAX_LABELS = 20;

	/**
	 * Reasons that add up what a property's values lost. They're recorded
	 * value by value under the collection, so each property's name is kept
	 * once.
	 */
	private const BY_PROPERTY = array( self::RELATION_LINK_NOT_IMPORTED, self::FORMATTING_NOT_IMPORTED, self::PEOPLE_LIMIT );

	/**
	 * Losses keyed by reason, in the shape described above.
	 *
	 * @var array<string,array>
	 */
	private array $reasons;

	/**
	 * Picks up a report saved earlier with `to_array()`.
	 *
	 * @param array $reasons Saved report.
	 */
	public function __construct( array $reasons = array() ) {
		$this->reasons = $reasons;
	}

	/**
	 * Records something that didn't come across.
	 *
	 * @param string     $reason      Why it was lost.
	 * @param string     $kind        What it was.
	 * @param int|string $document_id Where to fix it: a document, or for a
	 *                                preview, the source's id for it.
	 * @param int        $count       How many.
	 * @param string     $label       Name to show next to the document, like a
	 *                                property's name.
	 * @param string     $cause       What went wrong, more precisely than the
	 *                                reason; see the class docblock.
	 * @param string     $detail      What the cause refers to, like the
	 *                                property a rollup depends on.
	 */
	public function add( string $reason, string $kind, int|string $document_id, int $count = 1, string $label = '', string $cause = '', string $detail = '' ): void {
		if ( $count < 1 ) {
			return;
		}

		$entry = $this->reasons[ $reason ] ?? array(
			'count'     => 0,
			'kinds'     => array(),
			'documents' => array(),
		);

		$entry['count']         += $count;
		$entry['kinds'][ $kind ] = ( $entry['kinds'][ $kind ] ?? 0 ) + $count;

		if ( isset( $entry['documents'][ $document_id ] ) || count( $entry['documents'] ) < self::MAX_DOCUMENTS ) {
			$document                   = $entry['documents'][ $document_id ] ?? array( 'kinds' => array() );
			$document['kinds'][ $kind ] = ( $document['kinds'][ $kind ] ?? 0 ) + $count;
			$labels                     = $document['labels'] ?? array();
			$is_repeated                = in_array( $reason, self::BY_PROPERTY, true ) && in_array( $label, $labels, true );
			if ( '' !== $label && ! $is_repeated && count( $labels ) < self::MAX_LABELS ) {
				$document['labels'][] = $label;
			}
			if ( '' !== $cause ) {
				$entry_cause = array_filter(
					array(
						'cause'  => $cause,
						'label'  => $label,
						'detail' => $detail,
					),
					'strlen'
				);
				$causes      = $document['causes'] ?? array();
				if ( ! in_array( $entry_cause, $causes, true ) && count( $causes ) < self::MAX_LABELS ) {
					$document['causes'][] = $entry_cause;
				}
			}
			$entry['documents'][ $document_id ] = $document;
		}

		$this->reasons[ $reason ] = $entry;
	}

	/**
	 * Records a batch of losses for one document.
	 *
	 * @param int                             $document_id Where to fix them.
	 * @param array<string,array<string,int>> $counts      Counts by reason, then kind.
	 */
	public function add_counts( int $document_id, array $counts ): void {
		foreach ( $counts as $reason => $kinds ) {
			foreach ( $kinds as $kind => $count ) {
				$this->add( (string) $reason, (string) $kind, $document_id, (int) $count );
			}
		}
	}

	/**
	 * A saved report in the shape the Import screen renders: a list of
	 * reasons, each with its counts and the documents it happened to.
	 * Documents `$target` returns null for, like ones the user can't open,
	 * are left out of the list but still counted.
	 *
	 * @param array<string,array> $reasons Saved report.
	 * @param callable            $target  Display data for a document key,
	 *                                     or null.
	 * @return array[]
	 */
	public static function for_display( array $reasons, callable $target ): array {
		$skipped = array();
		foreach ( $reasons as $reason => $entry ) {
			$documents = array();
			foreach ( (array) ( $entry['documents'] ?? array() ) as $id => $losses ) {
				$document = $target( $id );
				if ( null === $document ) {
					continue;
				}
				$document['kinds']  = (object) ( $losses['kinds'] ?? array() );
				$document['labels'] = array_values( (array) ( $losses['labels'] ?? array() ) );
				$document['causes'] = array_map(
					static fn( $cause ): array => array(
						'cause'  => (string) ( $cause['cause'] ?? '' ),
						'label'  => (string) ( $cause['label'] ?? '' ),
						'detail' => (string) ( $cause['detail'] ?? '' ),
					),
					array_values( (array) ( $losses['causes'] ?? array() ) )
				);
				$documents[]        = $document;
			}

			$skipped[] = array(
				'reason'    => (string) $reason,
				'count'     => (int) ( $entry['count'] ?? 0 ),
				'kinds'     => (object) ( $entry['kinds'] ?? array() ),
				'documents' => $documents,
			);
		}
		return $skipped;
	}

	/**
	 * The report in the shape described above, for saving.
	 *
	 * @return array<string,array>
	 */
	public function to_array(): array {
		return $this->reasons;
	}
}
