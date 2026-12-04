<?php
/**
 * REST endpoint for the site's recent imports.
 *
 * GET /cortext/v1/imports returns the imports `ReportStore` keeps, newest
 * first, with the documents each one names resolved into links. A document
 * the user can't open (in Trash, archived, or not theirs to edit) isn't
 * listed; its losses still count toward the reason's total.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Import\ReportStore;
use Cortext\PostType\Document;
use WP_REST_Response;

final class ImportsController {

	private const NAMESPACE = 'cortext/v1';

	private Documents $documents;

	/**
	 * Documents resolved during this request, by id, or null when the user
	 * can't open them.
	 *
	 * @var array<int,array<string,mixed>|null>
	 */
	private array $targets = array();

	public function __construct( ?Documents $documents = null ) {
		$this->documents = $documents ?? new Documents();
	}

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/imports',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_imports' ),
				'permission_callback' => array( $this, 'can_read' ),
			)
		);
	}

	/**
	 * Same capability as running an import.
	 */
	public function can_read(): bool {
		return current_user_can( 'edit_posts' );
	}

	public function get_imports(): WP_REST_Response {
		$stored = ReportStore::all();

		// Load every document the imports name in one go, instead of one
		// at a time while formatting them.
		$ids = array();
		foreach ( $stored as $import ) {
			$ids[] = (int) ( $import['document_id'] ?? 0 );
			foreach ( (array) ( $import['skipped'] ?? array() ) as $entry ) {
				$ids = array_merge( $ids, array_map( 'intval', array_keys( (array) ( $entry['documents'] ?? array() ) ) ) );
			}
		}
		$ids = array_values( array_unique( array_filter( $ids ) ) );
		if ( array() !== $ids ) {
			_prime_post_caches( $ids, true, true );
		}

		$imports = array();
		foreach ( $stored as $import ) {
			$imports[] = $this->format_import( $import );
		}

		return new WP_REST_Response( array( 'imports' => $imports ), 200 );
	}

	/**
	 * One saved import in the shape the Import screen renders.
	 *
	 * @param array $import Import saved by `ReportStore::add()`.
	 * @return array<string,mixed>
	 */
	private function format_import( array $import ): array {
		$document = $this->target( (int) ( $import['document_id'] ?? 0 ) );

		$skipped = array();
		foreach ( (array) ( $import['skipped'] ?? array() ) as $reason => $entry ) {
			$documents = array();
			foreach ( (array) ( $entry['documents'] ?? array() ) as $id => $losses ) {
				$target = $this->target( (int) $id );
				if ( null === $target ) {
					continue;
				}
				$target['kinds']  = (object) ( $losses['kinds'] ?? array() );
				$target['labels'] = array_values( (array) ( $losses['labels'] ?? array() ) );
				$target['causes'] = array_map(
					static fn( $cause ): array => array(
						'cause'  => (string) ( $cause['cause'] ?? '' ),
						'label'  => (string) ( $cause['label'] ?? '' ),
						'detail' => (string) ( $cause['detail'] ?? '' ),
					),
					array_values( (array) ( $losses['causes'] ?? array() ) )
				);
				$documents[]      = $target;
			}

			$skipped[] = array(
				'reason'    => (string) $reason,
				'count'     => (int) ( $entry['count'] ?? 0 ),
				'kinds'     => (object) ( $entry['kinds'] ?? array() ),
				'documents' => $documents,
			);
		}

		return array(
			'id'          => (string) ( $import['id'] ?? '' ),
			'source'      => (string) ( $import['source'] ?? '' ),
			'kind'        => (string) ( $import['kind'] ?? '' ),
			'document'    => $document,
			'status'      => (string) ( $import['status'] ?? '' ),
			'message'     => $import['message'] ?? null,
			'processed'   => (int) ( $import['processed'] ?? 0 ),
			'updating'    => (bool) ( $import['updating'] ?? false ),
			'created'     => (int) ( $import['created'] ?? 0 ),
			'updated'     => (int) ( $import['updated'] ?? 0 ),
			'trashed'     => (int) ( $import['trashed'] ?? 0 ),
			'left'        => (int) ( $import['left'] ?? 0 ),
			'finished_at' => (string) ( $import['finished_at'] ?? '' ),
			'skipped'     => $skipped,
		);
	}

	/**
	 * Link data for a document the current user can open, or null. Says
	 * whether it's a collection, for its icon.
	 *
	 * @param int $id Document id.
	 * @return array<string,mixed>|null
	 */
	private function target( int $id ): ?array {
		if ( ! array_key_exists( $id, $this->targets ) ) {
			$target = $this->documents->format_target( $id );
			if ( ! is_wp_error( $target ) ) {
				$target['is_collection'] = Document::is_collection( $id );
			}
			$this->targets[ $id ] = is_wp_error( $target ) ? null : $target;
		}
		return $this->targets[ $id ];
	}
}
