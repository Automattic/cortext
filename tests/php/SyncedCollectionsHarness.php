<?php
/**
 * What tests of synced collections share: the hooks a collection needs, and
 * creating, syncing and reading one through REST.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\PostType\Field;
use Cortext\PostType\TrashCascade;
use Cortext\Runtime\Experiments;
use Cortext\Sources\Sources;
use Cortext\Sync\RunLedger;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_REST_Request;
use WP_REST_Response;

trait SyncedCollectionsHarness {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	/**
	 * Registers documents, fields and collections, and turns synced
	 * collections on. Register sources and REST controllers after it.
	 */
	protected function set_up_synced_collections(): void {
		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();
		add_post_type_support( Document::POST_TYPE, 'cortext-document' );
		// Before WorDBless stores the post.
		add_filter( 'wp_insert_post_data', array( new DocumentIdentity(), 'prepend_header_blocks' ), 9, 2 );

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_database_slashing();

		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );

		$archive_cascade = new ArchiveCascade();
		$archive_cascade->register_status();
		$archive_cascade->register_meta();
		$archive_cascade->register();
		( new TrashCascade() )->register();
		( new DocumentWriteGuard() )->register();

		( new Sources() )->register();
		update_option( Experiments::OPTION, array( Sources::EXPERIMENT => true ) );
	}

	protected function tear_down_synced_collections(): void {
		remove_all_filters( 'cortext_sources' );
		remove_all_filters( 'cortext_experiments' );
		remove_all_filters( 'cortext_sync_tick_seconds' );
		$this->uninstall_database_slashing();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
	}

	protected function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_synced_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}

	/**
	 * Creates a synced collection through REST.
	 *
	 * @param string $type   Source type.
	 * @param array  $config Settings for the source.
	 */
	protected function create_synced( string $type, array $config ): WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/sources/collections' );
		$request->set_param( 'type', $type );
		$request->set_param( 'config', $config );
		return rest_do_request( $request );
	}

	/**
	 * Runs one tick of a collection's sync.
	 *
	 * @param int  $id   Collection document ID.
	 * @param bool $full Whether to list everything.
	 */
	protected function sync( int $id, bool $full = false ): WP_REST_Response {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/collections/{$id}/sync" );
		$request->set_param( 'full', $full );
		return rest_do_request( $request );
	}

	/**
	 * Syncs until the run is done, and returns the last answer.
	 *
	 * @param int  $id   Collection document ID.
	 * @param bool $full Whether to list everything.
	 */
	protected function sync_until_done( int $id, bool $full = false ): array {
		for ( $i = 0; $i < 20; $i++ ) {
			$response = $this->sync( $id, $full );
			$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
			if ( $response->get_data()['done'] ) {
				return $response->get_data();
			}
		}
		$this->fail( 'The sync never finished.' );
	}

	/**
	 * The collection's rows from its source, in any status, by source id.
	 *
	 * @param int $id Collection document ID.
	 * @return array<string,int>
	 */
	protected function rows( int $id ): array {
		$rows = array();
		$ids  = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => 'any',
				'tax_query'      => RunLedger::collection_tax_query( $id ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				'fields'         => 'ids',
				'posts_per_page' => -1,
			)
		);
		foreach ( $ids as $row_id ) {
			$source_id = (string) get_post_meta( (int) $row_id, Sources::META_ROW_ID, true );
			if ( '' !== $source_id ) {
				$rows[ $source_id ] = (int) $row_id;
			}
		}
		ksort( $rows );
		return $rows;
	}

	/**
	 * Adds a text property in Cortext.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $name          Property name.
	 */
	protected function add_field( int $collection_id, string $name ): int {
		$field_id = (int) Field::save(
			array(
				'title'  => $name,
				'status' => 'private',
				'type'   => 'text',
			)
		);
		( new Documents() )->save(
			array(
				'id'     => $collection_id,
				'fields' => array_merge( Document::collection_field_ids( $collection_id ), array( $field_id ) ),
			)
		);
		return $field_id;
	}
}
