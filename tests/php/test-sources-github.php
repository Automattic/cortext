<?php
/**
 * Tests for synced collections of GitHub issues and pull requests.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Collections\ViewConfig;
use Cortext\GitHub\Connection;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\PostType\Field;
use Cortext\PostType\TrashCascade;
use Cortext\Relations;
use Cortext\Rest\GitHubController;
use Cortext\Rest\RowsManualOrder;
use Cortext\Rest\SourcesController;
use Cortext\Rest\SubItemMove;
use Cortext\Runtime\Experiments;
use Cortext\Sources\GitHubIssues;
use Cortext\Sources\Sources;
use Cortext\SubItems;
use Cortext\Sync\RunLedger;
use Cortext\Sync\SyncRunner;
use Cortext\Taxonomy\MentionTaxonomy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Sources_GitHub extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private const TOKEN = 'github_pat_good';

	/**
	 * Issues GitHub has, by number.
	 *
	 * @var array<int,array>
	 */
	private array $issues = array();

	/**
	 * Comments by issue number.
	 *
	 * @var array<int,array[]>
	 */
	private array $comments = array();

	/**
	 * Addresses asked for, in order.
	 *
	 * @var string[]
	 */
	private array $requests = array();

	private bool $rate_limited = false;

	private bool $is_private = false;

	/**
	 * The repository's labels.
	 *
	 * @var array[]
	 */
	private array $labels = array();

	private int $comment_pages = 1;

	/**
	 * Runs once, right after the first page of issues is served.
	 *
	 * @var callable|null
	 */
	private $between_pages = null;

	private int $admin_id;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();
		add_post_type_support( Document::POST_TYPE, 'cortext-document' );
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

		$this->issues        = array();
		$this->comments      = array();
		$this->requests      = array();
		$this->rate_limited  = false;
		$this->between_pages = null;
		add_filter( 'pre_http_request', array( $this, 'fake_github' ), 10, 3 );
		add_filter( 'cortext_sources', array( GitHubIssues::class, 'register' ) );
		( new Sources() )->register();
		update_option( Experiments::OPTION, array( Sources::EXPERIMENT => true ) );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new SourcesController() )->register();
		( new GitHubController() )->register();
		do_action( 'rest_api_init' );

		$this->admin_id = (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_github_', false ),
				'user_pass'  => 'password',
				'role'       => 'administrator',
			)
		);
		wp_set_current_user( $this->admin_id );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_github' ), 10 );
		remove_all_filters( 'cortext_sources' );
		remove_all_filters( 'cortext_experiments' );
		$this->uninstall_database_slashing();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_connecting_checks_the_token_and_never_returns_it(): void {
		$response = $this->connect( self::TOKEN );

		$this->assertSame( 200, $response->get_status() );
		$this->assertTrue( $response->get_data()['connected'] );
		$this->assertSame( 'ada', $response->get_data()['login'] );
		$this->assertStringNotContainsString( self::TOKEN, (string) wp_json_encode( $response->get_data() ) );
		$this->assertSame( self::TOKEN, ( new Connection( $this->admin_id ) )->token() );

		$this->assertSame( 401, $this->connect( 'github_pat_bad' )->get_status() );
		$this->assertSame( self::TOKEN, ( new Connection( $this->admin_id ) )->token(), 'A rejected token leaves the connection as it was.' );
	}

	public function test_a_public_repository_syncs_without_an_account(): void {
		$this->issue( 1, 'Bug' );
		$id = (int) $this->create( 'acme/widgets' )->get_data()['id'];

		$this->sync_until_done( $id );

		$this->assertCount( 1, $this->rows( $id ) );
		$this->assertTrue( Sources::describe( $id )['can_sync'] );
	}

	public function test_a_public_repository_goes_on_when_the_token_stops_working(): void {
		$this->issue( 1, 'Bug' );
		$id = $this->synced_collection();
		update_user_meta( $this->admin_id, Connection::META_KEY, array( 'token' => 'github_pat_expired' ) );

		$this->sync_until_done( $id );

		$this->assertCount( 1, $this->rows( $id ) );
		$this->assertNull( ( new Connection( $this->admin_id ) )->token() );
	}

	public function test_sub_issues_nest_under_their_parent(): void {
		// The sub-issue comes in first, before its parent has a document.
		$parent = array( 'parent_issue_url' => 'https://api.github.com/repos/acme/widgets/issues/2' );
		$this->issue( 1, 'Part', $parent );
		$this->issue( 2, 'Whole' );
		$this->issue( 3, 'Orphan', array( 'parent_issue_url' => 'https://api.github.com/repos/acme/other/issues/2' ) );
		$id = (int) $this->create( 'acme/widgets' )->get_data()['id'];
		$this->sync_until_done( $id );

		$rows  = $this->rows( $id );
		$field = SubItems::parent_field_id( $id );
		$this->assertSame( array( $rows[1002] ), Relations::relation_values( $rows[1001], $field ) );
		$this->assertSame( array(), Relations::relation_values( $rows[1003], $field ) );
		$this->assertTrue( Sources::is_synced_field( $field ) );
		$this->assertTrue( Sources::is_synced_field( SubItems::children_field_id( $id ) ) );

		$this->issue( 1, 'Part', array( 'updated_at' => gmdate( 'Y-m-d\TH:i:s\Z', time() + 60 ) ) );
		$this->sync_until_done( $id );
		$this->assertSame( array(), Relations::relation_values( $rows[1001], $field ), 'Taking it out on GitHub takes it out here.' );
	}

	public function test_references_to_synced_issues_become_mentions(): void {
		$this->issue(
			1,
			'Fix',
			array(
				'body_html'    => '<p>Fixes <a class="issue-link" href="https://github.com/acme/widgets/issues/2">#2</a>, unlike <a class="issue-link" href="https://github.com/acme/widgets/issues/9">#9</a> and <a href="https://github.com/acme/widgets/issues/2">that one</a>.</p>',
				'html_url'     => 'https://github.com/acme/widgets/pull/1',
				'pull_request' => array( 'merged_at' => null ),
			)
		);
		$this->issue( 2, 'Wobbly & loose' );
		$id = (int) $this->create( 'acme/widgets' )->get_data()['id'];
		$this->sync_until_done( $id );

		$rows    = $this->rows( $id );
		$content = get_post_field( 'post_content', $rows[1001] );
		$this->assertSame( array( $rows[1002] ), MentionTaxonomy::extract_target_ids( $content ) );
		$this->assertStringContainsString( '>Wobbly &amp; loose</a>', $content );
		$this->assertStringContainsString( 'issues/9">#9</a>', $content, 'An issue that isn\'t here stays a link.' );
		$this->assertStringContainsString( 'issues/2">that one</a>', $content, 'A link with its own words stays as written.' );

		$this->assertSame( $rows[1001], Sources::find_by_url( 'https://github.com/Acme/widgets/issues/1' ), 'A pull request answers to its issue address too.' );
		$this->assertSame( 0, Sources::find_by_url( 'https://github.com/acme/widgets/issues/9' ) );
		wp_set_current_user( 0 );
		$this->assertSame( 0, Sources::find_by_url( 'https://github.com/acme/widgets/issues/1' ), 'Only for people who can read it.' );
	}

	public function test_a_first_sync_reads_comments_in_bulk_unless_there_are_too_many(): void {
		$this->issue( 1, 'Bug' );
		$this->comments[1] = array(
			array(
				'user'       => array( 'login' => 'grace' ),
				'created_at' => '2026-12-02T10:00:00Z',
				'body_html'  => '<p>Flamingo.</p>',
			),
		);
		$this->sync_until_done( $this->synced_collection() );
		$this->assertSame( array(), array_values( preg_grep( '#/issues/1/comments#', $this->requests ) ) );

		$this->comment_pages = 50;
		$id                  = $this->synced_collection();
		$this->sync_until_done( $id );
		$this->assertCount( 1, preg_grep( '#/issues/1/comments#', $this->requests ) );
		$this->assertStringContainsString( 'Flamingo', get_post_field( 'post_content', $this->rows( $id )[1001] ) );
	}

	public function test_a_new_collection_opens_with_its_views(): void {
		$id    = (int) $this->create( 'acme/widgets' )->get_data()['id'];
		$views = ViewConfig::for_collection( $id )['view_list'];

		$this->assertSame( array( 'Open issues', 'Board', 'Pull requests', 'Everything' ), array_column( $views, 'title' ) );
		$milestone = 'field-' . SyncRunner::source_fields( $id )['milestone']['id'];
		$this->assertSame( $milestone, $views[1]['view']['layoutByType']['board']['groupField'] );
	}

	public function test_labels_that_share_a_prefix_fill_in_a_property(): void {
		$label        = static fn( string $name ): array => array(
			'name'  => $name,
			'color' => 'd73a4a',
		);
		$this->labels = array_map( $label, array( 'area: canvas', 'area: shell', 'priority: low', 'priority: high', 'release: skip', 'wontfix' ) );
		$this->issue( 1, 'Bug', array( 'labels' => array_map( $label, array( 'area: canvas', 'area: shell', 'priority: high' ) ) ) );
		$this->issue( 2, 'Plain' );
		$id = (int) $this->create( 'acme/widgets' )->get_data()['id'];
		$this->sync_until_done( $id );

		$fields = SyncRunner::source_fields( $id );
		$rows   = $this->rows( $id );
		$this->assertSame( array( 'canvas', 'shell' ), get_post_meta( $rows[1001], 'field-' . $fields['label:area']['id'], false ) );
		$this->assertSame( 'high', $this->value( $rows[1001], $fields['label:priority'] ) );
		$this->assertSame( '', $this->value( $rows[1002], $fields['label:priority'] ) );
		$this->assertArrayNotHasKey( 'label:release', $fields );
		$this->assertSame( array( 'high', 'low' ), array_column( json_decode( get_post_meta( $fields['label:priority']['id'], 'options', true ), true ), 'value' ) );
		$this->assertSame( 'field-' . $fields['label:priority']['id'], ViewConfig::for_collection( $id )['view_list'][1]['view']['layout']['groupField'] );
	}

	public function test_a_private_repository_needs_a_connection_and_access(): void {
		$this->is_private = true;
		$this->assertSame( 'cortext_github_not_found', $this->create( 'acme/widgets' )->get_data()['code'] );

		$this->connect( self::TOKEN );
		$this->assertSame( 'cortext_github_repo', $this->create( 'not a repo' )->get_data()['code'] );
		$this->assertSame( 404, $this->create( 'acme/secret' )->get_status() );

		$created = $this->create( 'https://github.com/Acme/Widgets/issues' );
		$this->assertSame( 201, $created->get_status() );
		$this->assertSame( 'acme/widgets', Sources::of( $created->get_data()['id'] )['config']['repo'], 'GitHub\'s spelling of the name is kept.' );
	}

	public function test_only_what_comes_from_a_public_repository_can_be_published(): void {
		$this->issue( 1, 'Plans' );
		$this->is_private = true;
		$id               = $this->synced_collection();
		$this->sync_until_done( $id );
		$row = $this->rows( $id )[1001];
		foreach ( array( $id, $row ) as $document_id ) {
			$this->assertSame( 'cortext_source_private', $this->publish( $document_id )->get_data()['code'] );
			$this->assertSame( 'private', get_post_status( $document_id ) );
		}

		$this->is_private = false;
		$this->assertSame( 200, $this->publish( $this->synced_collection() )->get_status() );
	}

	private function publish( int $document_id ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $document_id );
		$request->set_param( 'status', 'publish' );
		return rest_do_request( $request );
	}

	public function test_a_synced_sub_issue_cant_move_under_another_document(): void {
		$this->issue( 1, 'Part', array( 'parent_issue_url' => 'https://api.github.com/repos/acme/widgets/issues/2' ) );
		$this->issue( 2, 'Whole' );
		$this->issue( 3, 'Other' );
		$id = (int) $this->create( 'acme/widgets' )->get_data()['id'];
		$this->sync_until_done( $id );
		$rows = $this->rows( $id );

		$moved = ( new SubItemMove( new RowsManualOrder() ) )->move( $id, $rows[1001], $rows[1003], null, null, null );
		$this->assertSame( 'cortext_sub_items_synced', $moved->get_error_code() );
		$this->assertSame( array( $rows[1002] ), Relations::relation_values( $rows[1001], SubItems::parent_field_id( $id ) ) );
	}

	public function test_the_first_sync_brings_open_items_and_recently_closed_ones(): void {
		$this->issue(
			1,
			'Open bug',
			array(
				'labels' => array(
					array(
						'name'  => 'bug',
						'color' => 'd73a4a',
					),
				),
			)
		);
		$this->issue(
			2,
			'Merged fix',
			array(
				'state'        => 'closed',
				'closed_at'    => gmdate( 'Y-m-d\TH:i:s\Z', time() - DAY_IN_SECONDS ),
				'pull_request' => array( 'merged_at' => '2026-12-01T00:00:00Z' ),
			)
		);
		$this->issue(
			3,
			'Old',
			array(
				'state'      => 'closed',
				'updated_at' => '2020-01-01T00:00:00Z',
				'closed_at'  => '2020-01-01T00:00:00Z',
			)
		);
		$id = $this->synced_collection();

		$this->sync_until_done( $id );

		$rows = $this->rows( $id );
		$this->assertSame( array( 'Open bug', 'Merged fix' ), array_values( array_map( static fn( $row ) => get_post_field( 'post_title', $row ), $rows ) ) );
		$fields = SyncRunner::source_fields( $id );
		$this->assertSame( 'Open', $this->value( $rows[1001], $fields['state'] ) );
		$this->assertSame( 'Merged', $this->value( $rows[1002], $fields['state'] ) );
		$this->assertSame( 'pull', $this->value( $rows[1002], $fields['kind'] ) );
		$this->assertSame( array( 'bug' ), get_post_meta( $rows[1001], 'field-' . $fields['labels']['id'], false ) );
		$this->assertSame( 'red', json_decode( get_post_meta( $fields['labels']['id'], 'options', true ), true )[0]['color'] );
		$this->assertSame( 'https://github.com/acme/widgets/issues/1', $this->value( $rows[1001], $fields['link'] ) );
	}

	public function test_closing_an_issue_on_github_shows_after_the_next_sync(): void {
		$this->issue( 1, 'Bug' );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row      = $this->rows( $id )[1001];
		$priority = $this->add_text_field( $id );
		update_post_meta( $row, "field-{$priority}", 'High' );

		$this->issue(
			1,
			'Bug',
			array(
				'state'      => 'closed',
				'closed_at'  => gmdate( 'Y-m-d\TH:i:s\Z' ),
				'updated_at' => gmdate( 'Y-m-d\TH:i:s\Z', time() + 60 ),
			)
		);
		$this->requests = array();
		$this->sync_until_done( $id );

		$this->assertSame( 'Closed', $this->value( $row, SyncRunner::source_fields( $id )['state'] ) );
		$this->assertSame( 'High', get_post_meta( $row, "field-{$priority}", true ), 'Properties added in Cortext keep their values.' );
		$this->assertStringContainsString( 'state=all', $this->requests[0] );
		$this->assertStringContainsString( 'since=', $this->requests[0], 'A later sync asks for what changed since the last one.' );
	}

	public function test_the_body_and_comments_become_searchable_content(): void {
		$this->issue( 1, 'Bug', array( 'body_html' => '<p>The widget <strong>wobbles</strong>.</p>' ) );
		$this->comments[1] = array(
			array(
				'user'       => array( 'login' => 'grace' ),
				'created_at' => '2026-12-02T10:00:00Z',
				'body_html'  => '<p>Seen it on a flamingo too.</p>',
			),
		);
		$id                = $this->synced_collection();

		$this->sync_until_done( $id );

		$content = get_post_field( 'post_content', $this->rows( $id )[1001] );
		$this->assertStringContainsString( '<strong>wobbles</strong>', $content );
		$this->assertStringContainsString( 'flamingo', $content );
		$this->assertStringContainsString( '<strong>grace</strong>', $content );
		$this->assertTrue( has_block( 'cortext/document-properties', $content ) );
		$this->assertSame( $content, serialize_blocks( parse_blocks( $content ) ), 'The content is valid block markup.' );
	}

	public function test_comments_become_cards_with_their_writer_and_a_link_to_reply(): void {
		$markup = GitHubIssues::content( '<p>Body.</p>', array( $this->comment( 'grace', 'https://avatars.githubusercontent.com/u/7?v=4' ), $this->comment( 'ada' ) ), 'https://github.com/o/r/issues/1' );

		$this->assertSame( 2, substr_count( $markup, '<article class="wp-block-group cortext-comment">' ) );
		$this->assertStringContainsString( '2 comments</h2>', $markup );
		$this->assertStringContainsString( 'data-initials="GR" style="background-image:url(https://avatars.githubusercontent.com/u/7?s=48)"></span> <strong>grace</strong> <time datetime="2026-12-02T10:00:00Z">', $markup );
		$this->assertStringContainsString( 'data-initials="AD"></span>', $markup, 'Without a picture, the initials show.' );
		$this->assertStringContainsString( 'href="https://github.com/o/r/issues/1#issuecomment-new"', $markup );
		$this->assertStringNotContainsString( '<details', $markup );
		$this->assertSame( $markup, serialize_blocks( parse_blocks( $markup ) ), 'The content is valid block markup.' );
	}

	public function test_a_long_conversation_folds_its_middle(): void {
		$people = array_map( fn( int $number ): array => $this->comment( "person{$number}" ), range( 1, 11 ) );
		$folded = static fn( array $comments ): array => array_values( array_filter( parse_blocks( GitHubIssues::content( '', $comments ) )[0]['innerBlocks'], static fn( array $block ): bool => 'core/details' === $block['blockName'] ) );

		$this->assertSame( array(), $folded( array_slice( $people, 1 ) ), 'Ten stay open.' );
		$folds = $folded( $people );
		$this->assertCount( 1, $folds );
		$this->assertCount( 3, $folds[0]['innerBlocks'] );
		$this->assertStringContainsString( 'Show 3 more comments', $folds[0]['innerHTML'] );
		$this->assertStringContainsString( 'person4', serialize_block( $folds[0]['innerBlocks'][0] ), 'The first three stay open.' );
	}

	public function test_comments_a_bot_leaves_in_a_row_fold_together(): void {
		$bot    = $this->comment( 'github-actions[bot]' );
		$markup = GitHubIssues::content( '', array( $bot, $bot, $this->comment( 'grace' ), $bot ) );

		$this->assertStringContainsString( '4 comments</h2>', $markup );
		$this->assertStringContainsString( '<summary>2 comments from github-actions</summary>', $markup );
		$this->assertStringContainsString( '<summary>1 comment from github-actions</summary>', $markup );
	}

	/**
	 * A comment as GitHub sends it.
	 *
	 * @param string $login  Who wrote it.
	 * @param string $avatar Address of their picture.
	 */
	private function comment( string $login, string $avatar = '' ): array {
		return array(
			'user'       => array(
				'login'      => $login,
				'avatar_url' => $avatar,
			),
			'created_at' => '2026-12-02T10:00:00Z',
			'body_html'  => '<p>Seen it too.</p>',
		);
	}

	public function test_attached_files_keep_an_address_that_lasts(): void {
		$signed = static fn( string $jwt ): string => '<p><a href="https://private-user-images.githubusercontent.com/7/42-460d6082-3721-4e69-bfc7-29ef9d681eb3.png?jwt=' . $jwt . '"><img src="https://private-user-images.githubusercontent.com/7/42-460d6082-3721-4e69-bfc7-29ef9d681eb3.png?jwt=' . $jwt . '" alt="Bug"></a></p>';
		$markup = GitHubIssues::content( $signed( 'a.b-c' ), array( array( 'body_html' => $signed( 'd.e_f' ) ) ) );

		$this->assertSame( 2, substr_count( $markup, '<img src="https://github.com/user-attachments/assets/460d6082-3721-4e69-bfc7-29ef9d681eb3" alt="Bug"/>' ) );
		$this->assertStringNotContainsString( 'jwt', $markup );
		$this->assertSame( GitHubIssues::content( $signed( 'one' ), array() ), GitHubIssues::content( $signed( 'two' ), array() ), 'Signing it again changes nothing.' );
	}

	public function test_only_the_kind_the_collection_asks_for_comes_in(): void {
		$this->issue( 1, 'Issue' );
		$this->issue( 2, 'Pull', array( 'pull_request' => array( 'merged_at' => null ) ) );
		$id = $this->synced_collection( array( 'kinds' => 'issues' ) );

		$this->sync_until_done( $id );

		$this->assertSame( array( 1001 ), array_keys( $this->rows( $id ) ) );
		$this->assertArrayNotHasKey( 'kind', SyncRunner::source_fields( $id ) );
	}

	public function test_a_sync_of_the_whole_history_takes_out_deleted_issues(): void {
		$this->issue( 1, 'Kept' );
		$this->issue( 2, 'Deleted' );
		$id = $this->synced_collection( array( 'history' => 'all' ) );
		$this->sync_until_done( $id );
		$gone = $this->rows( $id )[1002];

		unset( $this->issues[2] );
		$this->sync_until_done( $id );
		$this->assertSame( 'private', get_post_status( $gone ), 'A sync of what changed can\'t tell what was deleted.' );

		$this->sync_until_done( $id, true );
		$this->assertSame( 'trash', get_post_status( $gone ) );
	}

	public function test_a_rate_limit_waits_and_carries_on(): void {
		$this->issue( 1, 'Bug' );
		$id                 = $this->synced_collection();
		$this->rate_limited = true;

		$response = $this->sync( $id );

		$this->assertSame( 429, $response->get_status() );
		$this->assertGreaterThan( 0, $response->get_data()['data']['retry_after'] );
		$asked = count( $this->requests );
		$this->assertSame( 429, $this->sync( $id )->get_status() );
		$this->assertCount( $asked, $this->requests, 'GitHub isn\'t asked again before the time it gave.' );
		$this->rate_limited = false;
		$job                = get_option( 'cortext_sync_job_' . $id );
		$job['not_before']  = 0;
		update_option( 'cortext_sync_job_' . $id, $job, false );
		$this->sync_until_done( $id );
		$this->assertCount( 1, $this->rows( $id ) );
	}

	public function test_an_issue_updated_while_a_sync_pages_through_isnt_missed(): void {
		for ( $number = 1; $number <= 110; $number++ ) {
			$this->issue( $number, "Issue {$number}", array( 'created_at' => sprintf( '2026-11-01T00:%02d:%02dZ', intdiv( $number, 60 ), $number % 60 ) ) );
		}
		$id = $this->synced_collection( array( 'history' => 'all' ) );
		// The first issue gets a comment once the first page is read,
		// which makes it the most recently updated.
		$this->between_pages = function (): void {
			$this->issues[1]['updated_at'] = gmdate( 'Y-m-d\TH:i:s\Z' );
		};

		$this->sync_until_done( $id );

		$this->assertCount( 110, $this->rows( $id ) );
		$this->assertSame( array(), array_filter( $this->rows( $id ), static fn( int $row ): bool => 'trash' === get_post_status( $row ) ) );
	}

	public function test_a_token_github_turns_down_is_forgotten_so_its_owner_can_connect_again(): void {
		$this->is_private = true;
		$this->issue( 1, 'Bug' );
		$id = $this->synced_collection();
		update_user_meta( $this->admin_id, Connection::META_KEY, array( 'token' => 'github_pat_expired' ) );

		$response = $this->sync( $id );

		$this->assertSame( 401, $response->get_status() );
		$this->assertNull( ( new Connection( $this->admin_id ) )->token() );
		$this->assertFalse( Sources::describe( $id )['can_sync'] );
	}

	/**
	 * Label colors land on the nearest option color.
	 *
	 * @dataProvider label_colors
	 *
	 * @param string $hex   GitHub label color.
	 * @param string $color Option color.
	 */
	public function test_label_colors_map_to_the_option_palette( string $hex, string $color ): void {
		$this->assertSame( $color, GitHubIssues::palette_color( $hex ) );
	}

	public static function label_colors(): array {
		return array(
			'bug red'        => array( 'd73a4a', 'red' ),
			'enhancement'    => array( 'a2eeef', 'blue' ),
			'documentation'  => array( '0075ca', 'blue' ),
			'good first'     => array( '7057ff', 'purple' ),
			'help wanted'    => array( '008672', 'green' ),
			'wontfix white'  => array( 'ffffff', 'default' ),
			'duplicate gray' => array( 'cfd3d7', 'gray' ),
			'yellow'         => array( 'fbca04', 'yellow' ),
			'orange'         => array( 'e99695', 'red' ),
			'brown'          => array( '5f3a10', 'brown' ),
			'not a color'    => array( 'nope', 'default' ),
		);
	}

	/**
	 * Answers GitHub API requests from the issues in memory.
	 *
	 * @param mixed  $preempt Earlier answer.
	 * @param array  $args    Request arguments.
	 * @param string $url     Address.
	 * @return mixed
	 */
	public function fake_github( $preempt, array $args, string $url ) {
		if ( ! str_starts_with( $url, 'https://api.github.com/' ) ) {
			return $preempt;
		}
		$this->requests[] = $url;
		$token            = substr( (string) ( $args['headers']['Authorization'] ?? '' ), 7 );
		if ( '' !== $token && self::TOKEN !== $token ) {
			return self::answer( 401, array( 'message' => 'Bad credentials' ) );
		}
		if ( $this->rate_limited ) {
			return self::answer(
				403,
				array( 'message' => 'API rate limit exceeded' ),
				array(
					'x-ratelimit-remaining' => '0',
					'x-ratelimit-reset'     => (string) ( time() + 30 ),
				)
			);
		}

		$path = (string) wp_parse_url( $url, PHP_URL_PATH );
		parse_str( (string) wp_parse_url( $url, PHP_URL_QUERY ), $query );
		if ( '/user' === $path ) {
			return self::answer( 200, array( 'login' => 'ada' ) );
		}
		if ( '/repos/acme/widgets' === strtolower( $path ) ) {
			if ( $this->is_private && ! isset( $args['headers']['Authorization'] ) ) {
				return self::answer( 404, array( 'message' => 'Not Found' ) );
			}
			return self::answer(
				200,
				array(
					'full_name' => 'acme/widgets',
					'private'   => $this->is_private,
				)
			);
		}
		if ( '/repos/acme/widgets/labels' === $path ) {
			return self::answer( 200, $this->labels );
		}
		if ( '/repos/acme/widgets/issues/comments' === $path ) {
			$all = array();
			foreach ( $this->comments as $number => $comments ) {
				foreach ( $comments as $comment ) {
					$all[] = $comment + array( 'issue_url' => "https://api.github.com/repos/acme/widgets/issues/{$number}" );
				}
			}
			$headers = $this->comment_pages > 1 ? array( 'link' => "<{$url}&page=2>; rel=\"next\", <{$url}&page={$this->comment_pages}>; rel=\"last\"" ) : array();
			return self::answer( 200, $all, $headers );
		}
		if ( preg_match( '#^/repos/acme/widgets/issues/(\d+)/comments$#', $path, $match ) ) {
			return self::answer( 200, $this->comments[ (int) $match[1] ] ?? array() );
		}
		if ( '/repos/acme/widgets/issues' === $path ) {
			$since = isset( $query['since'] ) ? strtotime( (string) $query['since'] ) : 0;
			$state = (string) ( $query['state'] ?? 'open' );
			$items = array_values(
				array_filter(
					$this->issues,
					static fn( array $issue ): bool => ( 'all' === $state || $issue['state'] === $state )
						&& strtotime( $issue['updated_at'] ) >= $since
				)
			);
			// Pages by number, sorted as asked, like GitHub.
			$sort = 'updated' === ( $query['sort'] ?? 'created' ) ? 'updated_at' : 'created_at';
			usort( $items, static fn( array $a, array $b ): int => array( $a[ $sort ], $a['id'] ) <=> array( $b[ $sort ], $b['id'] ) );
			$per_page = (int) ( $query['per_page'] ?? 30 );
			$number   = (int) ( $query['page'] ?? 1 );
			$headers  = array();
			if ( count( $items ) > $number * $per_page ) {
				$headers['link'] = '<' . add_query_arg( 'page', $number + 1, $url ) . '>; rel="next"';
			}
			$answer = self::answer( 200, array_slice( $items, ( $number - 1 ) * $per_page, $per_page ), $headers );
			if ( null !== $this->between_pages ) {
				( $this->between_pages )();
				$this->between_pages = null;
			}
			return $answer;
		}
		return self::answer( 404, array( 'message' => 'Not Found' ) );
	}

	/**
	 * A canned HTTP answer.
	 *
	 * @param int   $status  Status.
	 * @param mixed $body    Body, encoded as JSON.
	 * @param array $headers Headers.
	 */
	private static function answer( int $status, $body, array $headers = array() ): array {
		return array(
			'headers'  => $headers,
			'body'     => (string) wp_json_encode( $body ),
			'response' => array(
				'code'    => $status,
				'message' => '',
			),
			'cookies'  => array(),
		);
	}

	/**
	 * Puts an issue on GitHub, or changes it.
	 *
	 * @param int    $number Issue number.
	 * @param string $title  Title.
	 * @param array  $extra  Other attributes.
	 */
	private function issue( int $number, string $title, array $extra = array() ): void {
		$this->issues[ $number ]             = array_merge(
			array(
				'id'         => 1000 + $number,
				'number'     => $number,
				'title'      => $title,
				'state'      => 'open',
				'labels'     => array(),
				'assignees'  => array(),
				'milestone'  => null,
				'user'       => array( 'login' => 'ada' ),
				'comments'   => 0,
				'created_at' => '2026-11-01T00:00:00Z',
				'updated_at' => gmdate( 'Y-m-d\TH:i:s\Z', time() - HOUR_IN_SECONDS ),
				'closed_at'  => null,
				'html_url'   => "https://github.com/acme/widgets/issues/{$number}",
				'body_html'  => '',
			),
			$extra
		);
		$this->issues[ $number ]['comments'] = count( $this->comments[ $number ] ?? array() );
	}

	private function connect( string $token ): \WP_REST_Response {
		$request = new WP_REST_Request( 'PUT', '/cortext/v1/github/connection' );
		$request->set_param( 'token', $token );
		return rest_do_request( $request );
	}

	private function create( string $repo, array $config = array() ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/sources/collections' );
		$request->set_param( 'type', GitHubIssues::TYPE );
		$request->set_param( 'config', array( 'repo' => $repo ) + $config );
		return rest_do_request( $request );
	}

	private function synced_collection( array $config = array() ): int {
		$this->connect( self::TOKEN );
		return (int) $this->create( 'acme/widgets', $config )->get_data()['id'];
	}

	private function sync( int $id, bool $full = false ): \WP_REST_Response {
		// Comments are fetched with their issue, so the counts follow them.
		foreach ( $this->issues as $number => $issue ) {
			$this->issues[ $number ]['comments'] = count( $this->comments[ $number ] ?? array() );
		}
		$request = new WP_REST_Request( 'POST', "/cortext/v1/collections/{$id}/sync" );
		$request->set_param( 'full', $full );
		return rest_do_request( $request );
	}

	private function sync_until_done( int $id, bool $full = false ): array {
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
	 * The collection's rows by GitHub id.
	 *
	 * @param int $id Collection document ID.
	 * @return array<int,int>
	 */
	private function rows( int $id ): array {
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
			$rows[ (int) get_post_meta( (int) $row_id, Sources::META_ROW_ID, true ) ] = (int) $row_id;
		}
		ksort( $rows );
		return $rows;
	}

	/**
	 * A row's value for a source field.
	 *
	 * @param int   $row_id Row document ID.
	 * @param array $field  `{ id, type }`.
	 */
	private function value( int $row_id, array $field ): string {
		return (string) get_post_meta( $row_id, 'field-' . $field['id'], true );
	}

	private function add_text_field( int $collection_id ): int {
		$field_id = (int) Field::save(
			array(
				'title'  => 'Priority',
				'status' => 'private',
				'type'   => 'text',
			)
		);
		( new \Cortext\Documents() )->save(
			array(
				'id'     => $collection_id,
				'fields' => array_merge( Document::collection_field_ids( $collection_id ), array( $field_id ) ),
			)
		);
		return $field_id;
	}
}
