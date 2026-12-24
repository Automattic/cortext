<?php
/**
 * Tests for Cortext\Documents\PublicPlaces.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\DataView;
use Cortext\Documents\PublicPlaces;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;

final class Test_Public_Places extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private int $author = 0;

	public function set_up(): void {
		parent::set_up();
		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();
		( new ArchiveCascade() )->register_status();
		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->author = $this->create_user( 'author' );
		wp_set_current_user( $this->author );
	}

	public function tear_down(): void {
		wp_set_current_user( 0 );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		parent::tear_down();
	}

	public function test_a_private_row_shows_in_its_published_collections_with_or_without_a_title(): void {
		$gifts   = $this->create_collection( 'Gifts', 'publish' );
		$kitchen = $this->create_collection( 'Kitchen', 'private' );
		$row     = $this->create_row( 'Moka pot', 'private', array( $gifts, $kitchen ) );
		$new     = $this->create_row( '', 'private', array( $gifts ) );
		$draft   = $this->create_row( 'Draft', 'draft', array( $gifts ) );

		$this->assertSame( array( 'Gifts' ), $this->titles( PublicPlaces::showing_row( get_post( $row ) ) ) );
		$this->assertSame( array( 'Gifts' ), $this->titles( PublicPlaces::showing_row( get_post( $new ) ) ) );
		$this->assertSame( array(), PublicPlaces::showing_row( get_post( $draft ) ) );

		$public = array_column( PublicPlaces::for_document( get_post( $row ) )['in'], 'public', 'title' );
		ksort( $public );
		$this->assertSame(
			array(
				'Gifts'   => true,
				'Kitchen' => false,
			),
			$public
		);
	}

	/**
	 * Archived and trashed documents and collections.
	 *
	 * @dataProvider retired_statuses
	 *
	 * @param string $status Status of the row, then of its collection.
	 */
	public function test_retired_rows_and_collections_show_nothing( string $status ): void {
		$gifts = $this->create_collection( 'Gifts', 'publish' );
		$row   = $this->create_row( 'Moka pot', $status, array( $gifts ) );
		$this->assertSame( array(), PublicPlaces::showing_row( get_post( $row ) ) );

		$old   = $this->create_collection( 'Old', $status );
		$other = $this->create_row( 'Teapot', 'private', array( $old ) );
		$this->assertSame( array(), PublicPlaces::for_document( get_post( $other ) )['in'] );
	}

	public static function retired_statuses(): array {
		return array(
			'archived' => array( 'crtxt_archived' ),
			'trashed'  => array( 'trash' ),
		);
	}

	public function test_lists_the_collections_a_page_shows_but_not_itself(): void {
		$gifts   = $this->create_collection( 'Gifts', 'publish' );
		$kitchen = $this->create_collection( 'Kitchen', 'private' );
		$page    = $this->create_document( 'Page', 'private', $this->views( array( $gifts, $kitchen, 999999 ) ) );
		$this->assertSame( array( 'Gifts', 'Kitchen' ), $this->titles( PublicPlaces::for_document( get_post( $page ) )['shows'] ) );

		$own               = get_post( $gifts );
		$own->post_content = $this->views( array( $gifts ) );
		$this->assertSame( array(), PublicPlaces::for_document( $own )['shows'] );
	}

	public function test_private_collections_the_user_cannot_read_are_left_out(): void {
		$gifts  = $this->create_collection( 'Gifts', 'publish' );
		$secret = $this->create_collection( 'Secret', 'private' );
		$row    = $this->create_row( 'Moka pot', 'private', array( $gifts, $secret ) );
		$page   = $this->create_document( 'Page', 'private', $this->views( array( $secret ) ) );

		wp_set_current_user( $this->create_user( 'author' ) );
		$this->assertSame( array( 'Gifts' ), $this->titles( PublicPlaces::for_document( get_post( $row ) )['in'] ) );
		$this->assertSame( array(), PublicPlaces::for_document( get_post( $page ) )['shows'] );
	}

	private function titles( array $collections ): array {
		return array_column( $collections, 'title' );
	}

	private function views( array $collection_ids ): string {
		return implode(
			'',
			array_map(
				static fn( int $id ): string => '<!-- wp:' . DataView::BLOCK_NAME . ' {"collectionId":' . $id . '} /-->',
				$collection_ids
			)
		);
	}

	private function create_document( string $title, string $status, string $content = '' ): int {
		// Keep the block JSON as a database would, unslashed.
		$this->install_final_post_storage();
		$id = (int) wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => $status,
				'post_title'   => $title,
				'post_content' => $content,
				'post_author'  => $this->author,
			)
		);
		$this->uninstall_database_slashing();
		return $id;
	}

	private function create_collection( string $title, string $status ): int {
		$id = $this->create_document( $title, $status );
		( new TraitTaxonomy() )->ensure_mirror_term( $id );
		return $id;
	}

	private function create_row( string $title, string $status, array $collection_ids ): int {
		$id = $this->create_document( $title, $status );
		wp_set_object_terms( $id, array_map( array( TraitTaxonomy::class, 'term_id_for_trait' ), $collection_ids ), TraitTaxonomy::TAXONOMY );
		DocumentPlacement::place_outside_tree( $id );
		return $id;
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
