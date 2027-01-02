<?php
/**
 * Two saves of the same document at almost the same moment. Each request
 * reads the document, then writes it, and the other person's save lands in
 * between: the text they saved has to stay.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\Taxonomy\TraitTaxonomy;
use PHPUnit\Framework\TestCase;
use WP_REST_Request;

final class Test_Simultaneous_Saves extends TestCase {

	private const NEWER = array(
		'post_title'   => 'Newer title',
		'post_content' => '<!-- wp:paragraph --><p>Newer "text" \\ 🙂</p><!-- /wp:paragraph -->',
		'post_excerpt' => 'Newer excerpt',
	);

	/**
	 * Posts to delete after each test.
	 *
	 * @var int[]
	 */
	private array $posts = array();

	private int $collection_id;
	private int $field_id;
	private int $row_id;

	protected function setUp(): void {
		wp_set_current_user( 1 );
		$this->collection_id = $this->create( Document::POST_TYPE, 'Tasks' );
		$this->field_id      = $this->create( Field::POST_TYPE, 'Note', array( 'type' => 'text' ), $this->collection_id );
		add_post_meta( $this->collection_id, 'cortext_fields', (string) $this->field_id );
		$this->row_id = $this->create_row( 'Plan' );
		( new Document() )->register_field_meta();
	}

	protected function tearDown(): void {
		foreach ( array_reverse( $this->posts ) as $id ) {
			wp_delete_post( $id, true );
		}
		$this->posts = array();
	}

	/**
	 * Every way to change a document without writing in it.
	 *
	 * @return array<string,array{callable(self):array{0:int,1:callable():mixed},2?:string[]}>
	 */
	public static function saves(): array {
		$document = static fn( array $params, array $written = array() ): array => array(
			static fn( self $test ): array => array(
				$test->row_id,
				static fn() => $test->send( 'POST', "/wp/v2/crtxt_documents/{$test->row_id}", $params ),
			),
			$written,
		);
		$action   = static fn( string $method, string $path, array $params = array(), string $before = '' ): array => array(
			static function ( self $test ) use ( $method, $path, $params, $before ): array {
				if ( '' !== $before ) {
					$test->send( 'POST', "/cortext/v1/documents/{$test->row_id}/{$before}" );
				}
				return array(
					$test->row_id,
					static fn() => $test->send( $method, str_replace( '%d', (string) $test->row_id, $path ), $params ),
				);
			},
		);

		return array(
			'property'                     => array(
				static fn( self $test ): array => array( $test->row_id, static fn() => $test->save_property( 'Changed' ) ),
			),
			'icon'                         => $document( array( 'meta' => array( 'cortext_document_icon' => '{"type":"emoji","value":"🙂"}' ) ) ),
			'cover'                        => $document( array( 'featured_media' => 0 ) ),
			'title'                        => $document( array( 'title' => 'Renamed' ), array( 'post_title' ) ),
			'text'                         => $document( array( 'content' => 'Written' ), array( 'post_content' ) ),
			'visibility'                   => $document( array( 'status' => 'publish' ) ),
			'move in the tree'             => array(
				static function ( self $test ): array {
					$page   = $test->create( Document::POST_TYPE, 'Page' );
					$parent = $test->create( Document::POST_TYPE, 'Parent' );
					return array(
						$page,
						static fn() => $test->send(
							'POST',
							"/wp/v2/crtxt_documents/{$page}",
							array(
								'parent'     => $parent,
								'menu_order' => 3,
							)
						),
					);
				},
			),
			'traits'                       => array(
				static function ( self $test ): array {
					$page = $test->create( Document::POST_TYPE, 'Page' );
					return array(
						$page,
						static fn() => $test->send( 'PATCH', "/cortext/v1/documents/{$page}/traits", array( 'add' => array( $test->collection_id ) ) ),
					);
				},
			),
			'relation'                     => array( static fn( self $test ): array => $test->relate( true ) ),
			'related document'             => array( static fn( self $test ): array => $test->relate( false ) ),
			'order and nesting'            => array(
				static function ( self $test ): array {
					$parent = $test->create_row( 'Parent' );
					$test->send( 'PUT', "/cortext/v1/collections/{$test->collection_id}/sub-items", array( 'enabled' => true ) );
					( new Document() )->register_field_meta();
					return array(
						$test->row_id,
						static fn() => $test->send(
							'POST',
							"/cortext/v1/documents/{$test->row_id}/reorder",
							array(
								'collection_id' => $test->collection_id,
								'parent_id'     => $parent,
								'current_sort'  => null,
							)
						),
					);
				},
			),
			'archive'                      => $action( 'POST', '/cortext/v1/documents/%d/archive' ),
			'unarchive'                    => $action( 'POST', '/cortext/v1/documents/%d/unarchive', array(), 'archive' ),
			'trash'                        => $action( 'DELETE', '/wp/v2/crtxt_documents/%d' ),
			'restore'                      => array(
				static function ( self $test ): array {
					$test->send( 'DELETE', "/wp/v2/crtxt_documents/{$test->row_id}" );
					return array( $test->row_id, static fn() => $test->send( 'POST', "/cortext/v1/documents/{$test->row_id}/restore" ) );
				},
			),
			'archived with its collection' => array(
				static fn( self $test ): array => $test->cascade( 'POST', '/cortext/v1/documents/%d/archive', Documents::STATUS_ARCHIVED ),
			),
			'trashed with its collection'  => array(
				static fn( self $test ): array => $test->cascade( 'DELETE', '/wp/v2/crtxt_documents/%d', Documents::STATUS_TRASH ),
			),
			'collection setting'           => array(
				static fn( self $test ): array => array(
					$test->collection_id,
					static fn() => $test->send( 'POST', "/wp/v2/crtxt_documents/{$test->collection_id}", array( 'meta' => array( 'cortext_collection_color' => 2 ) ) ),
				),
			),
			'template'                     => array(
				static function ( self $test ): array {
					$template = $test->create( Template::POST_TYPE, 'Template' );
					return array( $template, static fn() => $test->send( 'POST', "/wp/v2/crtxt_templates/{$template}", array( 'status' => 'publish' ) ) );
				},
			),
			'property settings'            => array(
				static fn( self $test ): array => array(
					$test->field_id,
					static fn() => $test->send( 'POST', "/wp/v2/crtxt_fields/{$test->field_id}", array( 'meta' => array( 'description' => 'About' ) ) ),
				),
			),
		);
	}

	/**
	 * The other save lands right after this one has read the document.
	 *
	 * @dataProvider saves
	 *
	 * @param callable $prepare Returns the post both save, and this save.
	 * @param string[] $written Columns this save does change.
	 */
	public function test_keeps_what_someone_else_saved_meanwhile( callable $prepare, array $written = array() ): void {
		[ $post_id, $save ] = $prepare( $this );

		wp_cache_flush();
		get_post( $post_id );
		$this->save_elsewhere( $post_id );
		$save();

		foreach ( self::NEWER as $column => $value ) {
			if ( ! in_array( $column, $written, true ) ) {
				$this->assertSame( $value, $this->stored( $post_id, $column ), $column );
			}
		}
	}

	/**
	 * The same, with the other save landing as late as it can: once WordPress
	 * has everything it's about to write.
	 *
	 * @dataProvider saves
	 *
	 * @param callable $prepare Returns the post both save, and this save.
	 * @param string[] $written Columns this save does change.
	 */
	public function test_keeps_what_someone_else_saved_right_before_the_write( callable $prepare, array $written = array() ): void {
		[ $post_id, $save ] = $prepare( $this );

		$raced = false;
		$race  = function ( int $id ) use ( $post_id, &$raced ): void {
			if ( ! $raced && $id === $post_id ) {
				$raced = true;
				$this->save_elsewhere( $post_id );
			}
		};
		wp_cache_flush();
		add_action( 'pre_post_update', $race );
		$save();
		remove_action( 'pre_post_update', $race );

		if ( ! $raced ) {
			// Only writes properties or terms, so there's no text to undo.
			$this->assertStringEndsWith( 'Older text', $this->stored( $post_id, 'post_content' ) );
			return;
		}
		foreach ( self::NEWER as $column => $value ) {
			if ( ! in_array( $column, $written, true ) ) {
				$this->assertSame( $value, $this->stored( $post_id, $column ), $column );
			}
		}
	}

	public function test_a_property_save_answers_with_the_newer_text(): void {
		get_post( $this->row_id );
		$this->save_elsewhere( $this->row_id );
		$response = $this->save_property( 'Changed' );

		$this->assertSame( 'Changed', get_post_meta( $this->row_id, "field-{$this->field_id}", true ) );
		$this->assertSame( self::NEWER['post_content'], $response['content']['raw'] );
	}

	public function test_a_property_save_still_moves_the_modified_date_and_runs_the_hooks(): void {
		global $wpdb;
		$wpdb->update( $wpdb->posts, array( 'post_modified_gmt' => '2020-01-01 00:00:00' ), array( 'ID' => $this->row_id ) );
		wp_cache_flush();
		$seen  = array();
		$see   = function ( int $id ) use ( &$seen ): void {
			if ( $id === $this->row_id ) {
				$seen[] = current_action();
			}
		};
		$hooks = array( 'pre_post_update', 'post_updated', 'save_post', 'wp_after_insert_post' );
		array_map( static fn( string $hook ) => add_action( $hook, $see ), $hooks );
		$this->save_property( 'Changed' );
		array_map( static fn( string $hook ) => remove_action( $hook, $see ), $hooks );

		$this->assertSame( $hooks, array_values( array_unique( $seen ) ) );
		$this->assertGreaterThan( '2026', $this->stored( $this->row_id, 'post_modified_gmt' ) );
	}

	public function test_changing_a_property_without_unfiltered_html_leaves_the_text_alone(): void {
		global $wpdb;
		$text = '<!-- wp:html --><iframe src="https://example.org"></iframe><!-- /wp:html -->';
		$wpdb->update( $wpdb->posts, array( 'post_content' => $text ), array( 'ID' => $this->row_id ) );
		wp_cache_flush();
		kses_init_filters();
		$this->save_property( 'Changed' );
		kses_remove_filters();

		$this->assertSame( $text, $this->stored( $this->row_id, 'post_content' ) );
	}

	public function test_an_untitled_document_still_gets_an_address(): void {
		global $wpdb;
		$wpdb->update(
			$wpdb->posts,
			array(
				'post_title' => '',
				'post_name'  => '',
			),
			array( 'ID' => $this->row_id )
		);
		wp_cache_flush();
		$this->save_property( 'Changed' );

		$this->assertStringStartsWith( (string) $this->row_id, $this->stored( $this->row_id, 'post_name' ) );
	}

	public function test_a_plugin_can_still_change_the_text_of_any_save(): void {
		$change = static function ( array $data ): array {
			$data['post_content'] = 'From a plugin';
			return $data;
		};
		add_filter( 'wp_insert_post_data', $change );
		$this->save_property( 'Changed' );
		remove_filter( 'wp_insert_post_data', $change );

		$this->assertSame( 'From a plugin', $this->stored( $this->row_id, 'post_content' ) );
	}

	public function test_a_save_can_empty_the_text_and_the_title(): void {
		$this->send(
			'POST',
			"/wp/v2/crtxt_documents/{$this->row_id}",
			array(
				'title'   => '',
				'content' => '',
			)
		);

		$this->assertSame( '', $this->stored( $this->row_id, 'post_content' ) );
		$this->assertSame( '', $this->stored( $this->row_id, 'post_title' ) );
	}

	public function test_other_post_types_save_as_wordpress_does(): void {
		$post_id = $this->create( 'post', 'Post' );
		$data    = null;
		$see     = static function ( int $id, array $saved ) use ( &$data ): void {
			$data = $saved;
		};
		add_action( 'pre_post_update', $see, 10, 2 );
		wp_update_post(
			array(
				'ID'         => $post_id,
				'menu_order' => 2,
			)
		);
		remove_action( 'pre_post_update', $see );

		$this->assertSame( 'Older text', $data['post_content'] );
	}

	public function test_refuses_a_property_layout_when_someone_else_saves_theirs_right_before_the_write(): void {
		$layout = fn( bool $visible ): array => array(
			'fields' => array(
				array(
					'field'   => "field-{$this->field_id}",
					'visible' => $visible,
				),
			),
		);
		$start  = $layout( true );
		$theirs = array( 'fields' => array() );
		add_post_meta( $this->collection_id, 'cortext_detail_layout', $start );

		$raced   = false;
		$race    = function ( $check, int $id, string $key ) use ( $theirs, &$raced ) {
			if ( ! $raced && $id === $this->collection_id && 'cortext_detail_layout' === $key ) {
				$raced = true;
				global $wpdb;
				$wpdb->update(
					$wpdb->postmeta,
					array( 'meta_value' => maybe_serialize( $theirs ) ),
					array(
						'post_id'  => $id,
						'meta_key' => $key,
					)
				);
			}
			return $check;
		};
		$request = new WP_REST_Request( 'POST', "/wp/v2/crtxt_documents/{$this->collection_id}" );
		$request->set_body_params(
			array(
				'meta'                       => array( 'cortext_detail_layout' => $layout( false ) ),
				'cortext_detail_layout_from' => $start,
			)
		);
		add_filter( 'update_post_metadata', $race, 10, 3 );
		$response = rest_do_request( $request );
		remove_filter( 'update_post_metadata', $race, 10 );

		$this->assertTrue( $raced );
		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( $theirs, $response->get_data()['data']['layout'] );
		wp_cache_flush();
		$this->assertSame( $theirs, get_post_meta( $this->collection_id, 'cortext_detail_layout', true ) );
	}

	private function save_property( string $value ): array {
		return $this->send( 'POST', "/wp/v2/crtxt_documents/{$this->row_id}", array( 'meta' => array( "field-{$this->field_id}" => $value ) ) );
	}

	/**
	 * A save relating two rows, and the row the other person writes in.
	 *
	 * @param bool $own Whether that's the row saved, or the one it links to.
	 * @return array{0:int,1:callable():mixed}
	 */
	private function relate( bool $own ): array {
		$other   = $this->create_row( 'Other' );
		$created = $this->send(
			'POST',
			"/cortext/v1/collections/{$this->collection_id}/fields",
			array(
				'title'                 => 'Related',
				'type'                  => 'relation',
				'related_collection_id' => $this->collection_id,
			)
		);
		( new Document() )->register_field_meta();
		return array(
			$own ? $this->row_id : $other,
			fn() => $this->send( 'POST', "/wp/v2/crtxt_documents/{$this->row_id}", array( 'meta' => array( "field-{$created['id']}" => array( $other ) ) ) ),
		);
	}

	/**
	 * A save that moves a collection, and its document along with it.
	 *
	 * @param string $method HTTP method.
	 * @param string $route  Route, with %d for the collection.
	 * @param string $status Status the document has to end up with.
	 * @return array{0:int,1:callable():mixed}
	 */
	private function cascade( string $method, string $route, string $status ): array {
		return array(
			$this->row_id,
			function () use ( $method, $route, $status ): void {
				$this->send( $method, str_replace( '%d', (string) $this->collection_id, $route ) );
				$this->assertSame( $status, $this->stored( $this->row_id, 'post_status' ) );
			},
		);
	}

	private function send( string $method, string $route, array $params = array() ): array {
		$request = new WP_REST_Request( $method, $route );
		$request->set_header( 'Content-Type', 'application/json' );
		$request->set_body( (string) wp_json_encode( (object) $params ) );
		$response = rest_do_request( $request );
		$this->assertLessThan( 300, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		return (array) $response->get_data();
	}

	/**
	 * What another request does: writes the row without this one's cached copy
	 * finding out.
	 *
	 * @param int $post_id Post to write.
	 */
	private function save_elsewhere( int $post_id ): void {
		global $wpdb;
		$wpdb->update( $wpdb->posts, self::NEWER, array( 'ID' => $post_id ) );
	}

	private function stored( int $post_id, string $column ): string {
		global $wpdb;
		return (string) $wpdb->get_var( $wpdb->prepare( 'SELECT %i FROM %i WHERE ID = %d', $column, $wpdb->posts, $post_id ) );
	}

	private function create_row( string $title ): int {
		$id = $this->create( Document::POST_TYPE, $title );
		wp_set_object_terms( $id, array( TraitTaxonomy::term_id_for_trait( $this->collection_id ) ), TraitTaxonomy::TAXONOMY );
		DocumentPlacement::place_outside_tree( $id );
		return $id;
	}

	private function create( string $post_type, string $title, array $meta = array(), int $parent_id = 0 ): int {
		$id            = (int) wp_insert_post(
			array(
				'post_type'    => $post_type,
				'post_status'  => 'private',
				'post_title'   => $title,
				'post_content' => 'Older text',
				'post_parent'  => $parent_id,
				'meta_input'   => $meta,
			)
		);
		$this->posts[] = $id;
		return $id;
	}
}
