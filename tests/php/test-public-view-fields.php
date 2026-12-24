<?php
/**
 * Tests for Cortext\Block\PublicViewFields.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\DataView;
use Cortext\Block\PublicViewFields;
use Cortext\Fields\OptionGroups;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use WorDBless\BaseTestCase;

final class Test_Public_View_Fields extends BaseTestCase {

	use DatabaseSlashing;

	private const COLLECTION_ID = 501;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		$this->install_final_post_storage();
	}

	public function tear_down(): void {
		$this->uninstall_database_slashing();
		wp_set_current_user( 0 );
		unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ] );

		parent::tear_down();
	}

	public function test_joins_the_views_of_every_block_showing_the_collection_nested_ones_included(): void {
		$source_id = $this->create_document(
			$this->data_view( self::COLLECTION_ID, array( 'fields' => array( 'title', 'field-1' ) ) )
			. serialize_block(
				array(
					'blockName'    => 'core/group',
					'attrs'        => array(),
					'innerBlocks'  => array(
						$this->parsed_data_view(
							self::COLLECTION_ID,
							array(
								'type'         => 'list',
								'fieldsByType' => array( 'list' => array( 'field-2', 'modified_by' ) ),
							)
						),
					),
					'innerHTML'    => '',
					'innerContent' => array( null ),
				)
			)
			. $this->data_view( self::COLLECTION_ID + 1, array( 'fields' => array( 'field-3' ) ) )
		);

		$this->assertSame(
			array( 'title', 'field-1', PublicViewFields::SUB_ITEMS, 'field-2', 'modified_by' ),
			array_keys( PublicViewFields::for_source( PublicViewFields::source_token( $source_id ), self::COLLECTION_ID, array( 1, 2, 3 ) ) )
		);
	}

	/**
	 * Only a plain table or list shows sub-items under their parent.
	 *
	 * @dataProvider views_and_whether_they_nest
	 *
	 * @param array $view  Saved view.
	 * @param bool  $nests Whether visitors get how documents nest.
	 */
	public function test_only_a_plain_table_or_list_shows_how_documents_nest( array $view, bool $nests ): void {
		$source = PublicViewFields::source_token( $this->create_document( $this->data_view( self::COLLECTION_ID, $view ) ) );

		$this->assertSame(
			$nests,
			isset( PublicViewFields::for_source( $source, self::COLLECTION_ID, array( 1 ) )[ PublicViewFields::SUB_ITEMS ] )
		);
	}

	public static function views_and_whether_they_nest(): array {
		return array(
			'table'          => array( array( 'type' => 'table' ), true ),
			'sorted table'   => array( array( 'sort' => array( 'field' => 'field-1' ) ), true ),
			'grouped table'  => array( array( 'groupBy' => array( 'field' => 'field-1' ) ), false ),
			'filtered table' => array( array( 'filters' => array( array( 'field' => 'field-1' ) ) ), false ),
			'list'           => array( array( 'type' => 'list' ), true ),
			'grouped list'   => array(
				array(
					'type'    => 'list',
					'groupBy' => array( 'field' => 'field-1' ),
				),
				false,
			),
			'filtered list'  => array(
				array(
					'type'    => 'list',
					'filters' => array( array( 'field' => 'field-1' ) ),
				),
				false,
			),
			'board'          => array( array( 'type' => 'board' ), false ),
		);
	}

	public function test_blocks_hidden_in_the_editor_show_nothing(): void {
		$hidden = array( 'metadata' => array( 'blockVisibility' => false ) );
		$block  = $this->parsed_data_view( self::COLLECTION_ID, array( 'fields' => array( 'field-2' ) ) );
		$source = $this->create_document(
			$this->data_view( self::COLLECTION_ID, array( 'fields' => array( 'field-1' ) ) )
			. serialize_block( array_replace_recursive( $block, array( 'attrs' => $hidden ) ) )
			. serialize_block(
				array(
					'blockName'    => 'core/group',
					'attrs'        => $hidden,
					'innerBlocks'  => array( $block ),
					'innerHTML'    => '',
					'innerContent' => array( null ),
				)
			)
		);

		$this->assertSame(
			array( 'title', 'field-1', PublicViewFields::SUB_ITEMS ),
			array_keys( PublicViewFields::for_source( PublicViewFields::source_token( $source ), self::COLLECTION_ID, array( 1, 2 ) ) )
		);
		$this->assertCount( 3, DataView::blocks_for_collection( get_post( $source )->post_content, self::COLLECTION_ID ) );
	}

	public function test_a_board_without_a_saved_grouping_keeps_the_status_it_groups_by(): void {
		$select = $this->create_field( 'select' );
		$status = $this->create_field( 'select', array( OptionGroups::META_KEY => '1' ) );
		$source = $this->create_document(
			$this->data_view(
				self::COLLECTION_ID,
				array(
					'type'         => 'board',
					'fieldsByType' => array( 'board' => array() ),
				)
			)
		);

		$this->assertSame(
			array( 'title', 'cover', "field-{$status}" ),
			array_keys( PublicViewFields::for_source( PublicViewFields::source_token( $source ), self::COLLECTION_ID, array( $select, $status ) ) )
		);
	}

	public function test_a_calendar_shows_its_cards_and_the_date_it_goes_by(): void {
		$text  = $this->create_field( 'text' );
		$start = $this->create_field( 'date' );
		$due   = $this->create_field( 'datetime' );
		$ids   = array( $text, $start, $due );
		$view  = array(
			'type'         => 'calendar',
			'mediaField'   => 'cover',
			'fieldsByType' => array( 'calendar' => array( "field-{$text}" ) ),
		);

		$this->assertSame(
			array( 'title', "field-{$text}", "field-{$due}" ),
			$this->keys_shown( $view + array( 'layout' => array( 'dateField' => "field-{$due}" ) ), $ids )
		);
		// Without a saved date it goes by the first one, or by Created.
		$this->assertSame( array( 'title', "field-{$text}", "field-{$start}" ), $this->keys_shown( $view, $ids ) );
		$this->assertSame( array( 'title', "field-{$text}", 'created_at' ), $this->keys_shown( $view, array( $text ) ) );
	}

	public function test_cards_show_their_files_preview_and_a_list_shows_no_cover_by_default(): void {
		$source_id = $this->create_document(
			$this->data_view(
				self::COLLECTION_ID,
				array(
					'type'         => 'grid',
					'mediaField'   => 'preview-field-9',
					'fieldsByType' => array( 'grid' => array() ),
				)
			)
			. $this->data_view(
				self::COLLECTION_ID,
				array(
					'type'         => 'list',
					'fieldsByType' => array( 'list' => array() ),
				)
			)
		);

		$this->assertSame(
			array( 'title', 'field-9', PublicViewFields::SUB_ITEMS ),
			array_keys( PublicViewFields::for_source( PublicViewFields::source_token( $source_id ), self::COLLECTION_ID, array( 9 ) ) )
		);
	}

	public function test_only_a_viewer_who_can_read_the_page_gets_its_signature(): void {
		$collection_id = $this->create_document( '' );
		$view          = $this->data_view( $collection_id, array( 'fields' => array( 'field-1' ) ) );
		$author_id     = $this->create_user( 'editor' );
		$protected     = $this->create_document( $view, 'publish', 'secret' );
		$draft         = $this->create_document( $view, 'draft', '', $author_id );

		$this->assertSame( '', PublicViewFields::source_token( $protected, $collection_id ) );
		$this->assertSame( '', PublicViewFields::source_token( $draft, $collection_id ) );

		$this->enter_password( 'secret' );
		wp_set_current_user( $author_id );
		$sources = array( PublicViewFields::source_token( $protected, $collection_id ), PublicViewFields::source_token( $draft, $collection_id ) );

		// Rows requests carry no cookies: the signature is enough.
		wp_set_current_user( 0 );
		unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ] );
		foreach ( $sources as $source ) {
			$this->assertSame(
				array( 'title', 'field-1', PublicViewFields::SUB_ITEMS ),
				array_keys( PublicViewFields::for_source( $source, $collection_id, array( 1 ) ) )
			);
		}
	}

	public function test_an_unpublished_page_is_signed_for_readers_of_the_collection_only(): void {
		$public_id  = $this->create_document( '' );
		$private_id = $this->create_document( '', 'private', '', $this->create_user( 'editor' ) );
		$view       = $this->data_view( $public_id, array( 'fields' => array( 'field-1' ) ) )
			. $this->data_view( $private_id, array( 'fields' => array( 'field-2' ) ) );

		// Contributors can't open collections in Cortext.
		$contributor_id = $this->create_user( 'contributor' );
		$draft          = $this->create_document( $view, 'draft', '', $contributor_id );
		wp_set_current_user( $contributor_id );
		$this->assertSame( '', PublicViewFields::source_token( $draft, $public_id ) );

		$author_id = $this->create_user( 'author' );
		$draft     = $this->create_document( $view, 'draft', '', $author_id );
		wp_set_current_user( $author_id );
		$source = PublicViewFields::source_token( $draft, $public_id );
		$this->assertNotSame( '', $source );
		$this->assertSame( '', PublicViewFields::source_token( $draft, $private_id ) );
		$this->assertSame( array( 'title', 'field-1', PublicViewFields::SUB_ITEMS ), array_keys( PublicViewFields::for_source( $source, $public_id, array( 1 ) ) ) );
		$this->assertSame( array( 'title' ), array_keys( PublicViewFields::for_source( $source, $private_id, array( 2 ) ) ) );
	}

	public function test_changing_the_password_or_unpublishing_voids_the_signature(): void {
		$view = $this->data_view( self::COLLECTION_ID, array( 'fields' => array( 'field-1' ) ) );
		$this->enter_password( 'secret' );
		$pages = array(
			array( $this->create_document( $view, 'publish', 'secret' ), array( 'post_password' => 'changed' ) ),
			array( $this->create_document( $view ), array( 'post_status' => 'draft' ) ),
		);

		foreach ( $pages as list( $source_id, $change ) ) {
			$source = PublicViewFields::source_token( $source_id );
			wp_update_post( array( 'ID' => $source_id ) + $change );

			$this->assertSame( array( 'title' ), array_keys( PublicViewFields::for_source( $source, self::COLLECTION_ID, array( 1 ) ) ) );
		}
	}

	/**
	 * Sets the cookie core sets once a visitor enters a page's password.
	 *
	 * @param string $password The page's password.
	 */
	private function enter_password( string $password ): void {
		require_once ABSPATH . WPINC . '/class-phpass.php';
		$_COOKIE[ 'wp-postpass_' . COOKIEHASH ] = ( new \PasswordHash( 8, true ) )->HashPassword( $password );
	}

	private function keys_shown( array $view, array $field_ids ): array {
		$source = $this->create_document( $this->data_view( self::COLLECTION_ID, $view ) );
		return array_keys( PublicViewFields::for_source( PublicViewFields::source_token( $source ), self::COLLECTION_ID, $field_ids ) );
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => "{$role}-" . wp_generate_password( 6, false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}

	private function create_document( string $content, string $status = 'publish', string $password = '', int $author_id = 0 ): int {
		return (int) wp_insert_post(
			array(
				'post_type'     => Document::POST_TYPE,
				'post_status'   => $status,
				'post_author'   => $author_id,
				'post_password' => $password,
				'post_title'    => 'Page',
				'post_content'  => $content,
			)
		);
	}

	private function create_field( string $type, array $meta = array() ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => ucfirst( $type ),
				'meta_input'  => array_merge( array( 'type' => $type ), $meta ),
			)
		);
	}

	private function data_view( int $collection_id, array $view ): string {
		return serialize_block( $this->parsed_data_view( $collection_id, $view ) );
	}

	private function parsed_data_view( int $collection_id, array $view ): array {
		return array(
			'blockName'    => DataView::BLOCK_NAME,
			'attrs'        => array(
				'collectionId' => $collection_id,
				'view'         => $view,
			),
			'innerBlocks'  => array(),
			'innerHTML'    => '',
			'innerContent' => array(),
		);
	}
}
