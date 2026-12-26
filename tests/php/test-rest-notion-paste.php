<?php
/**
 * Tests for converting blocks copied in Notion for the editor to paste.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Media\CortextMedia;
use Cortext\Notion\Importer;
use Cortext\PostType\Document;
use Cortext\Rest\NotionController;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

final class Test_Rest_Notion_Paste extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;
	use FakeNotionFiles;

	private const LINKED_PAGE = 'c1000000-0000-4000-8000-000000000001';

	/**
	 * Where a pasted block shows an uploaded file until it's copied.
	 */
	private const FILE = 'https://www.notion.so/image/attachment%3A388b3af3%3Aphoto.png?table=block&id=i&cache=v2';

	private int $document_id;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		$media = new CortextMedia();
		$media->register_taxonomy();
		add_action( 'add_attachment', array( $media, 'tag_if_from_cortext' ) );

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_fake_notion_files();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new NotionController() )->register();
		do_action( 'rest_api_init' );

		wp_set_current_user( $this->create_user( 'administrator' ) );
		$this->document_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Onboarding',
				'post_status' => 'private',
			)
		);
	}

	public function tear_down(): void {
		remove_all_actions( 'add_attachment' );
		$this->uninstall_fake_notion_files();
		wp_set_current_user( 0 );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();

		parent::tear_down();
	}

	public function test_returns_the_blocks_as_markup(): void {
		$response = $this->paste(
			$this->clipboard(
				array(
					'c' => $this->record( 'c', 'callout', array( 'title' => array( array( 'Welcome' ) ) ), array( 'page_icon' => '👋' ) ),
				)
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertStringContainsString( '<!-- wp:cortext/callout {"icon":{"type":"emoji","value":"👋"}', $response->get_data()['markup'] );
	}

	public function test_doesnt_wait_for_the_files(): void {
		$response = $this->paste(
			$this->clipboard(
				array(
					'i' => $this->record( 'i', 'image', array( 'source' => array( array( 'attachment:388b3af3:photo.png' ) ) ) ),
				)
			)
		);

		$this->assertSame( array(), $this->file_downloads );
		$this->assertStringContainsString( '<img src="' . esc_url( self::FILE ) . '"', $response->get_data()['markup'] );
	}

	public function test_copies_a_pasted_file_into_the_media_library_once(): void {
		$first  = $this->copy_file( self::FILE );
		$second = $this->copy_file( self::FILE );

		$this->assertSame( 200, $first->get_status() );
		$this->assertSame( array( self::FILE ), $this->file_downloads );
		$file = $first->get_data();
		$this->assertSame( $file, $second->get_data() );
		$this->assertSame( 'photo.png', wp_basename( (string) get_attached_file( $file['id'] ) ) );
		$this->assertSame( wp_get_attachment_url( $file['id'] ), $file['url'] );
	}

	public function test_says_when_a_file_couldnt_be_copied(): void {
		$this->expired_files = array( 'attachment%3A388b3af3%3Aphoto.png' );

		$response = $this->copy_file( self::FILE );

		$this->assertSame( 502, $response->get_status() );
	}

	/**
	 * The route downloads what it's given, so it only takes a paste's files.
	 *
	 * @dataProvider other_addresses
	 *
	 * @param string $url Address a paste doesn't leave.
	 */
	public function test_copies_nothing_but_pasted_files( string $url ): void {
		$response = $this->copy_file( $url );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( array(), $this->file_downloads );
	}

	public static function other_addresses(): array {
		$query = '?table=block&id=i&cache=v2';
		return array(
			'another site'          => array( 'https://images.test/image/attachment%3Aa%3Ab.png' . $query ),
			'Notion in another URL' => array( 'https://images.test/?u=https://www.notion.so/image/attachment%3Aa%3Ab.png' . $query ),
			'an address inside it'  => array( 'https://www.notion.so/image/' . rawurlencode( 'http://localhost/secret' ) . $query ),
			'another Notion page'   => array( 'https://www.notion.so/profile' ),
		);
	}

	public function test_copying_a_file_needs_a_document_the_user_can_edit(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$this->assertSame( 403, $this->copy_file( self::FILE )->get_status() );
	}

	public function test_links_mentions_of_imported_pages_to_their_documents(): void {
		$linked = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Handbook',
				'post_status' => 'private',
			)
		);
		update_post_meta( $linked, Importer::META_ROW_PAGE_ID, self::LINKED_PAGE );

		$response = $this->paste(
			$this->clipboard(
				array(
					'p' => $this->record(
						'p',
						'text',
						array(
							'title' => array(
								array( 'Read ' ),
								array( '‣', array( array( 'p', self::LINKED_PAGE, 'space' ) ) ),
							),
						)
					),
				)
			)
		);

		$this->assertStringContainsString( 'data-crtxt-mention="' . $linked . '"', $response->get_data()['markup'] );
	}

	public function test_fetches_callout_icons(): void {
		$response = $this->paste(
			$this->clipboard(
				array(
					'c' => $this->record( 'c', 'callout', array( 'title' => array( array( 'Tip' ) ) ), array( 'page_icon' => '/icons/question-mark_blue.svg' ) ),
				)
			)
		);

		$this->assertCount( 1, $this->icon_downloads );
		$this->assertStringContainsString( '"icon":{"type":"svg"', $response->get_data()['markup'] );
	}

	public function test_leaves_out_documents_the_user_cant_read(): void {
		$linked = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Salaries',
				'post_status' => 'private',
			)
		);
		update_post_meta( $linked, Importer::META_ROW_PAGE_ID, self::LINKED_PAGE );
		$hide = static fn( array $caps, string $cap, int $user_id, array $args ): array => 'read_post' === $cap && (int) ( $args[0] ?? 0 ) === $linked ? array( 'do_not_allow' ) : $caps;
		add_filter( 'map_meta_cap', $hide, 10, 4 );

		$response = $this->paste(
			$this->clipboard(
				array(
					'p' => $this->record( 'p', 'text', array( 'title' => array( array( '‣', array( array( 'p', self::LINKED_PAGE, 'space' ) ) ) ) ) ),
				)
			)
		);
		remove_filter( 'map_meta_cap', $hide, 10 );

		$markup = $response->get_data()['markup'];
		$this->assertStringNotContainsString( 'Salaries', $markup );
		$this->assertStringContainsString( 'https://www.notion.so/c1000000000040008000000000000001', $markup );
	}

	public function test_turns_away_what_isnt_notions_records(): void {
		$response = $this->paste( '{"blocks":"nope"}' );

		$this->assertSame( 422, $response->get_status() );
		$this->assertSame( 'cortext_notion_paste_unreadable', $response->as_error()->get_error_code() );
	}

	public function test_needs_a_document_the_user_can_edit(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$response = $this->paste( $this->clipboard( array( 'p' => $this->record( 'p', 'text' ) ) ) );

		$this->assertSame( 403, $response->get_status() );
	}

	private function copy_file( string $url ): WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/paste/file' );
		$request->set_param( 'url', $url );
		$request->set_param( 'document_id', $this->document_id );
		return rest_do_request( $request );
	}

	private function paste( string $blocks ): WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/paste' );
		$request->set_param( 'blocks', $blocks );
		$request->set_param( 'document_id', $this->document_id );
		return rest_do_request( $request );
	}

	/**
	 * What Notion puts on the clipboard for one copied block per record.
	 *
	 * @param array<string,array> $records Records by id.
	 */
	private function clipboard( array $records ): string {
		$blocks = array();
		foreach ( $records as $id => $record ) {
			$blocks[] = array(
				'blockId'      => $id,
				'blockSubtree' => array(
					'__version__' => 3,
					'block'       => array( $id => array( 'value' => $record ) ),
				),
			);
		}
		return (string) wp_json_encode( array( 'blocks' => $blocks ) );
	}

	private function record( string $id, string $type, array $properties = array(), array $format = array() ): array {
		return array(
			'id'         => $id,
			'type'       => $type,
			'properties' => $properties,
			'format'     => $format,
			'alive'      => true,
		);
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_paste_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
