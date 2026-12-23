<?php
/**
 * Synced collections: collections whose rows come from a source.
 *
 * A synced collection remembers its source, the settings it was created with
 * and who created it, whose connection it syncs with. Its rows and the
 * properties the source fills in carry the source's key for them; both are
 * read-only in Cortext, while properties added in Cortext stay editable and
 * syncing never touches them.
 *
 * Sources register through the `cortext_sources` filter, keyed by type.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sources;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\Runtime\Experiments;
use Cortext\Sync\RunLedger;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_REST_Request;

final class Sources {

	/** Experiment that turns synced collections on. */
	public const EXPERIMENT = 'synced-collections';

	/** On a collection: `{ type, config, user_id }` as JSON. */
	public const META_SOURCE = '_cortext_source';

	/** On a collection: when the last complete sync started (ISO 8601). */
	public const META_SYNCED_AT = '_cortext_source_synced_at';

	/** On a collection: why the last sync failed. */
	public const META_ERROR = '_cortext_source_error';

	/** On a row: its id in the source. */
	public const META_ROW_ID = '_cortext_source_id';

	/** On a row: its address in the source. */
	public const META_ROW_URL = '_cortext_source_url';

	/** On a row: what identifies its address (see `Source::row_key`). */
	public const META_ROW_KEY = '_cortext_source_row_key';

	/** Set on a row its source no longer has, kept for its other traits. */
	public const META_ROW_GONE = '_cortext_source_gone';

	/** On a field: the key of the source property it shows. */
	public const META_FIELD_KEY = '_cortext_source_key';

	/** Read-only REST field describing a collection's source. */
	public const REST_SOURCE = 'cortext_source';

	/** Read-only REST field saying a row comes from a source. */
	public const REST_SYNCED = 'cortext_synced';

	/** Read-only REST field saying where a synced row comes from. */
	public const REST_ORIGIN = 'cortext_synced_from';

	public function register(): void {
		add_filter( 'cortext_experiments', array( self::class, 'add_experiment' ) );
		add_action( 'rest_api_init', array( $this, 'register_rest_fields' ) );
		// After `RevisionThrottle`, which caps how many a document keeps.
		add_filter( 'wp_revisions_to_keep', array( self::class, 'no_revisions_for_synced_rows' ), 20, 2 );
	}

	/**
	 * Keeps no revisions of a row a source keeps up to date. Its title and
	 * content only change when a sync writes them, and the source has their
	 * history, so a revision per sync would pile up with nothing to restore.
	 *
	 * @param int      $num  Revisions to keep.
	 * @param \WP_Post $post Post being saved.
	 */
	public static function no_revisions_for_synced_rows( $num, $post ): int {
		return $post instanceof \WP_Post && self::is_synced_row( (int) $post->ID ) ? 0 : (int) $num;
	}

	/**
	 * Adds the synced collections experiment.
	 *
	 * @param array $experiments Registered experiments.
	 */
	public static function add_experiment( $experiments ): array {
		$experiments   = is_array( $experiments ) ? $experiments : array();
		$experiments[] = array(
			'id'          => self::EXPERIMENT,
			'label'       => __( 'Synced collections', 'cortext' ),
			'description' => __( 'Collections whose documents come from somewhere else and stay up to date.', 'cortext' ),
			'group'       => __( 'Collections', 'cortext' ),
		);
		return $experiments;
	}

	public static function enabled(): bool {
		return ( new Experiments() )->is_enabled( self::EXPERIMENT );
	}

	public function register_rest_fields(): void {
		register_rest_field(
			Document::POST_TYPE,
			self::REST_SOURCE,
			array(
				'get_callback' => static fn( array $post ): ?array => self::describe( (int) $post['id'] ),
				'schema'       => array(
					'description' => __( 'Where a synced collection gets its rows, or null.', 'cortext' ),
					'type'        => array( 'object', 'null' ),
					'context'     => array( 'view', 'edit' ),
					'readonly'    => true,
				),
			)
		);
		register_rest_field(
			Document::POST_TYPE,
			self::REST_SYNCED,
			array(
				'get_callback' => static fn( array $post ): bool => self::is_synced_row( (int) $post['id'] ),
				'schema'       => array(
					'description' => __( 'Whether the document is a row a source keeps up to date.', 'cortext' ),
					'type'        => 'boolean',
					'context'     => array( 'view', 'edit' ),
					'readonly'    => true,
				),
			)
		);
		register_rest_field(
			Document::POST_TYPE,
			self::REST_ORIGIN,
			array(
				'get_callback' => static fn( array $post ): ?array => self::origin( (int) $post['id'] ),
				'schema'       => array(
					'description' => __( 'Where a synced document comes from, or null.', 'cortext' ),
					'type'        => array( 'object', 'null' ),
					'context'     => array( 'edit' ),
					'readonly'    => true,
				),
			)
		);
	}

	/**
	 * Where a synced row comes from: its source's name, its address there and
	 * whether the source no longer has it. Null for any other document.
	 *
	 * @param int $row_id Row document ID.
	 * @return array{type:string,name:string,url:string,gone:bool}|null
	 */
	public static function origin( int $row_id ): ?array {
		if ( ! self::is_synced_row( $row_id ) ) {
			return null;
		}
		$synced = self::of( (int) get_post_meta( $row_id, RunLedger::META_OWNER, true ) );
		return array(
			'type' => $synced['type'] ?? '',
			'name' => null === $synced ? '' : $synced['source']->name(),
			'url'  => (string) get_post_meta( $row_id, self::META_ROW_URL, true ),
			'gone' => '' !== (string) get_post_meta( $row_id, self::META_ROW_GONE, true ),
		);
	}

	/**
	 * Where a trait of a document comes from, when its source put it there:
	 * the same as `origin`, or null for a trait someone added.
	 *
	 * @param int $document_id   Document ID.
	 * @param int $collection_id The trait's collection.
	 * @return array{type:string,name:string,url:string,gone:bool}|null
	 */
	public static function trait_origin( int $document_id, int $collection_id ): ?array {
		return (int) get_post_meta( $document_id, RunLedger::META_OWNER, true ) === $collection_id && null !== self::of( $collection_id )
			? self::origin( $document_id )
			: null;
	}

	/**
	 * The synced document a web address opens in its source, that the current
	 * user can read, or 0.
	 *
	 * @param string $url A web address.
	 */
	public static function find_by_url( string $url ): int {
		foreach ( self::all() as $source ) {
			$key = $source->row_key( $url );
			if ( null === $key ) {
				continue;
			}
			$ids = get_posts(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => array( 'private', 'publish' ),
					'meta_key'       => self::META_ROW_KEY, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
					'meta_value'     => $key, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
					'orderby'        => 'ID',
					'order'          => 'ASC',
					'fields'         => 'ids',
					'posts_per_page' => 10,
					'no_found_rows'  => true,
				)
			);
			foreach ( $ids as $id ) {
				if ( current_user_can( 'read_post', (int) $id ) ) {
					return (int) $id;
				}
			}
		}
		return 0;
	}

	/**
	 * Registered sources, by type.
	 *
	 * @return array<string,Source>
	 */
	public static function all(): array {
		/**
		 * Filters the sources synced collections can get their rows from.
		 *
		 * @param array<string,Source> $sources Sources by type.
		 */
		$sources = apply_filters( 'cortext_sources', array() );
		return array_filter( is_array( $sources ) ? $sources : array(), static fn( $source ): bool => $source instanceof Source );
	}

	public static function get( string $type ): ?Source {
		return self::all()[ $type ] ?? null;
	}

	/**
	 * A synced collection's source, its settings and who created it, or null
	 * for any other document, or when its source isn't registered.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array{type:string,config:array,user_id:int,source:Source}|null
	 */
	public static function of( int $collection_id ): ?array {
		$stored = json_decode( (string) get_post_meta( $collection_id, self::META_SOURCE, true ), true );
		if ( ! is_array( $stored ) ) {
			return null;
		}
		$source = self::get( (string) ( $stored['type'] ?? '' ) );
		if ( null === $source ) {
			return null;
		}
		return array(
			'type'    => (string) $stored['type'],
			'config'  => (array) ( $stored['config'] ?? array() ),
			'user_id' => (int) ( $stored['user_id'] ?? 0 ),
			'source'  => $source,
		);
	}

	/**
	 * Makes a collection a synced one.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $type          Source type.
	 * @param array  $config        Settings, as the source checked them.
	 * @param int    $user_id       User whose connection it syncs with.
	 */
	public static function attach( int $collection_id, string $type, array $config, int $user_id ): void {
		update_post_meta(
			$collection_id,
			self::META_SOURCE,
			wp_slash(
				(string) wp_json_encode(
					array(
						'type'    => $type,
						'config'  => $config,
						'user_id' => $user_id,
					)
				)
			)
		);
	}

	/**
	 * What the client shows about a synced collection, or null for any other
	 * document.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array{type:string,name:string,label:string,url:string,synced_at:string,error:string,can_sync:bool,stale_after:int,is_owner:bool}|null
	 */
	public static function describe( int $collection_id ): ?array {
		$synced = self::of( $collection_id );
		if ( null === $synced ) {
			return null;
		}
		$source = $synced['source'];
		return array(
			'type'        => $synced['type'],
			'name'        => $source->name(),
			'label'       => $source->label( $synced['config'] ),
			'url'         => $source->url( $synced['config'] ),
			'synced_at'   => (string) get_post_meta( $collection_id, self::META_SYNCED_AT, true ),
			'error'       => (string) get_post_meta( $collection_id, self::META_ERROR, true ),
			'can_sync'    => $source->can_sync( $synced['config'], $synced['user_id'] ),
			'stale_after' => $source->stale_after(),
			'is_owner'    => get_current_user_id() === $synced['user_id'],
		);
	}

	/**
	 * Whether a field shows a property its source fills in.
	 *
	 * @param int $field_id Field ID.
	 */
	public static function is_synced_field( int $field_id ): bool {
		return $field_id > 0 && '' !== (string) get_post_meta( $field_id, self::META_FIELD_KEY, true );
	}

	/**
	 * Whether a document is a row a source keeps up to date.
	 *
	 * @param int $document_id Document ID.
	 */
	public static function is_synced_row( int $document_id ): bool {
		return $document_id > 0 && '' !== (string) get_post_meta( $document_id, self::META_ROW_ID, true );
	}

	/**
	 * Whether a document is a synced collection, or a row of one, whose
	 * source is private.
	 *
	 * @param int $document_id Document ID.
	 */
	public static function is_from_private_source( int $document_id ): bool {
		$collection_ids = array( $document_id );
		if ( self::is_synced_row( $document_id ) ) {
			$terms = get_the_terms( $document_id, TraitTaxonomy::TAXONOMY );
			foreach ( is_array( $terms ) ? $terms : array() as $term ) {
				$collection_ids[] = TraitTaxonomy::trait_id_from_slug( $term->slug );
			}
		}
		foreach ( $collection_ids as $collection_id ) {
			$synced = self::of( (int) $collection_id );
			if ( null !== $synced && $synced['source']->is_private( $synced['config'] ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Whether a REST request writes what the source fills in on a row: its
	 * title or its body.
	 *
	 * @param WP_REST_Request $request Incoming core REST request.
	 */
	public static function writes_synced_content( WP_REST_Request $request ): bool {
		return null !== $request->get_param( 'title' ) || null !== $request->get_param( 'content' );
	}
}
