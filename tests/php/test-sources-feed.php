<?php
/**
 * Tests for synced collections of RSS and Atom feeds.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Rest\SourcesController;
use Cortext\Sources\Feed;
use Cortext\Sources\Sources;
use Cortext\Sync\SyncRunner;
use WorDBless\BaseTestCase;
use WP_REST_Server;

final class Test_Sources_Feed extends BaseTestCase {

	use SyncedCollectionsHarness;

	private const RSS_URL  = 'https://example.com/feed/';
	private const ATOM_URL = 'https://example.com/atom.xml';

	/**
	 * Items the RSS feed lists, as RSS `<item>` XML.
	 *
	 * @var string[]
	 */
	private array $rss_items = array();

	/**
	 * Entries the Atom feed lists, as Atom `<entry>` XML.
	 *
	 * @var string[]
	 */
	private array $atom_entries = array();

	public function set_up(): void {
		parent::set_up();
		$this->set_up_synced_collections();

		$this->rss_items    = array();
		$this->atom_entries = array();
		// SimplePie hands text back in the site's charset, which a fresh
		// WorDBless site doesn't have.
		update_option( 'blog_charset', 'UTF-8' );
		add_filter( 'pre_http_request', array( $this, 'fake_web' ), 10, 3 );
		// Every read fetches the feed again, instead of the one an earlier
		// read cached.
		add_action( 'wp_feed_options', array( $this, 'skip_cache' ) );
		add_filter( 'cortext_sources', array( Feed::class, 'register' ) );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new SourcesController() )->register();
		do_action( 'rest_api_init' );

		wp_set_current_user( $this->create_user( 'administrator' ) );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_web' ), 10 );
		remove_action( 'wp_feed_options', array( $this, 'skip_cache' ) );
		$this->tear_down_synced_collections();
		parent::tear_down();
	}

	public function test_an_rss_feed_brings_its_items(): void {
		$this->rss_item(
			'1',
			'Hello &amp; welcome',
			'<description>First post.</description><category>News</category><category>Cats</category><dc:creator>Ada Lovelace</dc:creator>'
		);
		$this->rss_item( '2', 'Second', '<description>Another.</description><category>News</category>' );

		// A site's address leads to its feed.
		$created = $this->create_synced( Feed::TYPE, array( 'url' => 'https://example.com/' ) );
		$this->assertSame( 201, $created->get_status(), (string) wp_json_encode( $created->get_data() ) );
		$id     = (int) $created->get_data()['id'];
		$config = Sources::of( $id )['config'];
		$this->assertSame( self::RSS_URL, $config['url'] );
		$this->assertSame( 'Example Blog', Sources::describe( $id )['label'] );
		$this->assertSame( 'https://example.com/', Sources::describe( $id )['url'] );
		$this->assertTrue( Sources::describe( $id )['can_sync'] );

		$this->sync_until_done( $id );

		$rows   = $this->rows( $id );
		$fields = SyncRunner::source_fields( $id );
		$first  = $rows['https://example.com/?p=1'];
		$this->assertCount( 2, $rows );
		$this->assertSame( 'Hello & welcome', get_post_field( 'post_title', $first ) );
		$this->assertSame( 'Ada Lovelace', $this->value( $first, $fields['author'] ) );
		$this->assertSame( array( 'News', 'Cats' ), get_post_meta( $first, 'field-' . $fields['categories']['id'], false ) );
		$this->assertSame( array( 'News', 'Cats' ), array_column( json_decode( get_post_meta( $fields['categories']['id'], 'options', true ), true ), 'value' ) );
		$this->assertSame( 'https://example.com/posts/1/', $this->value( $first, $fields['link'] ) );
		$this->assertSame( '2026-12-01T10:00:00Z', gmdate( 'Y-m-d\TH:i:s\Z', (int) strtotime( $this->value( $first, $fields['published'] ) ) ) );
	}

	public function test_an_atom_feed_brings_its_entries(): void {
		$this->atom_entry( 'tag:example.com,2026:1', 'Atom entry', '<content type="html">&lt;p&gt;Body.&lt;/p&gt;</content><author><name>Grace</name></author><author><name>Ada</name></author><category term="dev" label="Development"/>' );

		$id = $this->synced_collection( self::ATOM_URL );
		$this->assertSame( 'Example Atom', Sources::describe( $id )['label'] );
		$this->sync_until_done( $id );

		$row    = $this->rows( $id )['tag:example.com,2026:1'];
		$fields = SyncRunner::source_fields( $id );
		$this->assertSame( 'Atom entry', get_post_field( 'post_title', $row ) );
		$this->assertSame( 'Grace, Ada', $this->value( $row, $fields['author'] ) );
		$this->assertSame( array( 'Development' ), get_post_meta( $row, 'field-' . $fields['categories']['id'], false ) );
		$this->assertSame( 'https://example.com/atom/1', $this->value( $row, $fields['link'] ) );
	}

	public function test_an_updated_item_updates_its_document(): void {
		$this->atom_entry( 'tag:example.com,2026:1', 'Draft title', '<content type="html">&lt;p&gt;Before.&lt;/p&gt;</content>' );
		$id = $this->synced_collection( self::ATOM_URL );
		$this->sync_until_done( $id );
		$row = $this->rows( $id )['tag:example.com,2026:1'];

		$this->atom_entries = array();
		$this->atom_entry( 'tag:example.com,2026:1', 'Final title', '<content type="html">&lt;p&gt;After.&lt;/p&gt;</content>', '2026-12-02T09:00:00Z' );
		$counts = $this->sync_until_done( $id )['counts'];

		$this->assertSame( 1, $counts['updated'] );
		$this->assertSame( 'Final title', get_post_field( 'post_title', $row ) );
		$this->assertStringContainsString( 'After.', get_post_field( 'post_content', $row ) );
		$this->assertStringNotContainsString( 'Before.', get_post_field( 'post_content', $row ) );
	}

	public function test_an_item_the_feed_drops_stays(): void {
		$this->rss_item( '1', 'Old', '<description>Old.</description>' );
		$this->rss_item( '2', 'New', '<description>New.</description>' );
		$id = $this->synced_collection( self::RSS_URL );
		$this->sync_until_done( $id );
		$old = $this->rows( $id )['https://example.com/?p=1'];

		unset( $this->rss_items['1'] );
		$this->sync_until_done( $id, true );

		$this->assertSame( 'private', get_post_status( $old ), 'A feed lists only its latest items, so one it drops wasn\'t deleted.' );
		$this->assertCount( 2, $this->rows( $id ) );
	}

	public function test_content_becomes_blocks_with_addresses_resolved_against_the_item(): void {
		$this->rss_item(
			'1',
			'Post',
			'<content:encoded><![CDATA[<h2>Heading</h2><p>Read <a href="../other/">this</a>.</p><p><img src="cat.jpg" alt="A cat"></p><script>alert(1)</script>]]></content:encoded><description>Short.</description>'
		);
		$this->rss_item( '2', 'Summary only', '<description><![CDATA[<p>Just a <em>summary</em>.</p>]]></description>' );
		$id = $this->synced_collection( self::RSS_URL );

		$this->sync_until_done( $id );

		$rows    = $this->rows( $id );
		$content = get_post_field( 'post_content', $rows['https://example.com/?p=1'] );
		$this->assertTrue( has_block( 'core/heading', $content ) );
		$this->assertTrue( has_block( 'core/image', $content ) );
		$this->assertStringContainsString( 'href="https://example.com/posts/other/"', $content );
		$this->assertStringContainsString( 'src="https://example.com/posts/1/cat.jpg"', $content );
		$this->assertStringNotContainsString( 'Short.', $content, 'The content wins over the description.' );
		$this->assertStringNotContainsString( '<script', $content );
		$this->assertSame( $content, serialize_blocks( parse_blocks( $content ) ), 'The content is valid block markup.' );
		$this->assertStringContainsString( '<em>summary</em>', get_post_field( 'post_content', $rows['https://example.com/?p=2'] ), 'The description stands in for missing content.' );
	}

	public function test_an_address_that_isnt_a_feed_is_turned_down(): void {
		$response = $this->create_synced( Feed::TYPE, array( 'url' => 'https://example.com/about/' ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_feed_unreadable', $response->get_data()['code'] );
		$this->assertSame( 'cortext_feed_url', $this->create_synced( Feed::TYPE, array( 'url' => 'ftp://example.com/feed' ) )->get_data()['code'] );
	}

	public function test_the_cache_lasts_as_long_as_the_collection_stays_fresh(): void {
		$lifetimes = array();
		$watch     = static function ( int $lifetime ) use ( &$lifetimes ): int {
			$lifetimes[] = $lifetime;
			return $lifetime;
		};
		add_filter( 'wp_feed_cache_transient_lifetime', $watch, 20 );
		$this->synced_collection( self::RSS_URL );
		remove_filter( 'wp_feed_cache_transient_lifetime', $watch, 20 );

		$this->assertSame( array( 15 * MINUTE_IN_SECONDS ), array_unique( $lifetimes ) );
		$this->assertSame( 12 * HOUR_IN_SECONDS, apply_filters( 'wp_feed_cache_transient_lifetime', 12 * HOUR_IN_SECONDS, self::RSS_URL ), 'Other feeds keep core\'s cache.' );
	}

	/**
	 * Turns SimplePie's cache off.
	 *
	 * @param \SimplePie\SimplePie $feed Feed about to be read.
	 */
	public function skip_cache( $feed ): void {
		$feed->enable_cache( false );
	}

	/**
	 * Answers requests for the fake site and its feeds.
	 *
	 * @param mixed  $preempt Earlier answer.
	 * @param array  $args    Request arguments.
	 * @param string $url     Address.
	 * @return mixed
	 */
	public function fake_web( $preempt, array $args, string $url ) {
		return match ( $url ) {
			'https://example.com/'       => self::answer( 200, 'text/html', '<!DOCTYPE html><html><head><title>Example</title><link rel="alternate" type="application/rss+xml" title="Example Blog" href="' . self::RSS_URL . '"></head><body><p>Hi.</p></body></html>' ),
			'https://example.com/about/' => self::answer( 200, 'text/html', '<!DOCTYPE html><html><head><title>About</title></head><body><p>No feed here.</p></body></html>' ),
			self::RSS_URL                => self::answer( 200, 'application/rss+xml', $this->rss() ),
			self::ATOM_URL               => self::answer( 200, 'application/atom+xml', $this->atom() ),
			default                      => self::answer( 404, 'text/html', 'Not found' ),
		};
	}

	/**
	 * Puts an item in the RSS feed.
	 *
	 * @param string $number Post number.
	 * @param string $title  Title, as XML.
	 * @param string $extra  More XML inside the item.
	 */
	private function rss_item( string $number, string $title, string $extra ): void {
		$this->rss_items[ $number ] = "<item><title>{$title}</title><link>https://example.com/posts/{$number}/</link><guid isPermaLink=\"false\">https://example.com/?p={$number}</guid><pubDate>Tue, 0{$number} Dec 2026 10:00:00 +0000</pubDate>{$extra}</item>";
	}

	/**
	 * Puts an entry in the Atom feed.
	 *
	 * @param string $id      Entry id.
	 * @param string $title   Title.
	 * @param string $extra   More XML inside the entry.
	 * @param string $updated When it was last updated.
	 */
	private function atom_entry( string $id, string $title, string $extra, string $updated = '2026-12-01T09:00:00Z' ): void {
		$this->atom_entries[ $id ] = "<entry><id>{$id}</id><title>{$title}</title><link rel=\"alternate\" href=\"https://example.com/atom/1\"/><published>2026-12-01T08:00:00Z</published><updated>{$updated}</updated>{$extra}</entry>";
	}

	private function rss(): string {
		return '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Example Blog</title><link>https://example.com/</link><description>Posts.</description>'
			. implode( '', $this->rss_items )
			. '</channel></rss>';
	}

	private function atom(): string {
		return '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Example Atom</title><id>tag:example.com,2026:feed</id><updated>2026-12-01T09:00:00Z</updated><link rel="alternate" href="https://example.com/"/><link rel="self" href="' . self::ATOM_URL . '"/>'
			. implode( '', $this->atom_entries )
			. '</feed>';
	}

	/**
	 * A canned HTTP answer.
	 *
	 * @param int    $status Status.
	 * @param string $type   Content type.
	 * @param string $body   Body.
	 */
	private static function answer( int $status, string $type, string $body ): array {
		return array(
			'headers'  => array( 'content-type' => $type ),
			'body'     => $body,
			'response' => array(
				'code'    => $status,
				'message' => '',
			),
			'cookies'  => array(),
		);
	}

	private function synced_collection( string $url ): int {
		$created = $this->create_synced( Feed::TYPE, array( 'url' => $url ) );
		$this->assertSame( 201, $created->get_status(), (string) wp_json_encode( $created->get_data() ) );
		return (int) $created->get_data()['id'];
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
}
