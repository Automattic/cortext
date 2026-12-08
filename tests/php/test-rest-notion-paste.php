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

	public function test_copies_uploaded_images_into_the_media_library(): void {
		$response = $this->paste(
			$this->clipboard(
				array(
					'i' => $this->record( 'i', 'image', array( 'source' => array( array( 'attachment:388b3af3:photo.png' ) ) ) ),
				)
			)
		);

		$this->assertCount( 1, $this->file_downloads );
		$this->assertStringStartsWith( 'https://www.notion.so/image/attachment%3A388b3af3%3Aphoto.png?table=block&id=i', $this->file_downloads[0] );
		$attachments = get_posts(
			array(
				'post_type'   => 'attachment',
				'post_status' => 'inherit',
				'fields'      => 'ids',
			)
		);
		$this->assertCount( 1, $attachments );
		$this->assertSame( 'photo.png', wp_basename( (string) get_attached_file( $attachments[0] ) ) );
		$this->assertStringContainsString( 'class="wp-image-' . $attachments[0] . '"', $response->get_data()['markup'] );
	}

	public function test_leaves_files_on_notions_address_once_time_runs_out(): void {
		add_filter( 'cortext_notion_paste_files_seconds', '__return_zero' );

		$response = $this->paste(
			$this->clipboard(
				array(
					'a' => $this->record( 'a', 'image', array( 'source' => array( array( 'attachment:f1:first.png' ) ) ) ),
					'b' => $this->record( 'b', 'image', array( 'source' => array( array( 'attachment:f2:second.png' ) ) ) ),
				)
			)
		);
		remove_filter( 'cortext_notion_paste_files_seconds', '__return_zero' );

		$this->assertCount( 1, $this->file_downloads );
		$markup = $response->get_data()['markup'];
		$this->assertStringContainsString( 'class="wp-image-', $markup );
		$this->assertStringContainsString( 'https://www.notion.so/image/attachment%3Af2%3Asecond.png', $markup );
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

	public function test_fetches_callout_icons_after_time_runs_out(): void {
		add_filter( 'cortext_notion_paste_files_seconds', '__return_zero' );

		$response = $this->paste(
			$this->clipboard(
				array(
					'a' => $this->record( 'a', 'image', array( 'source' => array( array( 'attachment:f1:first.png' ) ) ) ),
					'c' => $this->record( 'c', 'callout', array( 'title' => array( array( 'Tip' ) ) ), array( 'page_icon' => '/icons/question-mark_blue.svg' ) ),
				)
			)
		);
		remove_filter( 'cortext_notion_paste_files_seconds', '__return_zero' );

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
