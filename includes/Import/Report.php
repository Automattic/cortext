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
 *         ) ),
 *     )
 *
 * The reason says why something was lost (`unsupported_block`,
 * `unreadable`, `link_not_imported`, `unsupported_property`,
 * `save_failed`, `image_not_copied`) and the kind says what it was, in the source's own terms
 * (a block or property type). The document is where to go to fix it by
 * hand: the document that lost content, or the collection when the loss
 * belongs to it. Counts stay exact; only the list of documents is capped,
 * and whatever happened past the cap is `count` minus what's listed.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import;

defined( 'ABSPATH' ) || exit;

final class Report {

	public const UNSUPPORTED_BLOCK    = 'unsupported_block';
	public const UNREADABLE           = 'unreadable';
	public const LINK_NOT_IMPORTED    = 'link_not_imported';
	public const UNSUPPORTED_PROPERTY = 'unsupported_property';
	public const SAVE_FAILED          = 'save_failed';
	public const IMAGE_NOT_COPIED     = 'image_not_copied';

	/**
	 * Documents listed per reason. Bigger imports still count everything.
	 */
	public const MAX_DOCUMENTS = 50;

	/**
	 * Labels kept per document and reason.
	 */
	private const MAX_LABELS = 20;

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
	 * @param string $reason      Why it was lost.
	 * @param string $kind        What it was.
	 * @param int    $document_id Where to fix it.
	 * @param int    $count       How many.
	 * @param string $label       Name to show next to the document, like a
	 *                            property's name.
	 */
	public function add( string $reason, string $kind, int $document_id, int $count = 1, string $label = '' ): void {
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
			if ( '' !== $label && count( $document['labels'] ?? array() ) < self::MAX_LABELS ) {
				$document['labels'][] = $label;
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
	 * The report in the shape described above, for saving.
	 *
	 * @return array<string,array>
	 */
	public function to_array(): array {
		return $this->reasons;
	}
}
