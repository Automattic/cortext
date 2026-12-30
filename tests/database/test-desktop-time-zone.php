<?php
/**
 * Moves an app's site from UTC to the computer's time zone, and checks what
 * people had typed. Against a real database, since most of it is SQL and it
 * relies on a transaction.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\Collections\ViewConfig;
use Cortext\Formula\Materializer;
use Cortext\PostType\Document;
use Cortext\Runtime\DesktopTimeZone;
use DateTimeImmutable;
use DateTimeZone;
use PHPUnit\Framework\TestCase;
use RuntimeException;

final class Test_Desktop_Time_Zone extends TestCase {

	use DatabaseDocuments;

	private const ZONE = 'Europe/Madrid';

	private int $collection_id;
	private int $when;
	private int $day;

	/**
	 * Last post before the test, to delete what comes after.
	 *
	 * @var int
	 */
	private int $last_post;

	protected function setUp(): void {
		global $wpdb;

		parent::setUp();
		wp_set_current_user( 1 );
		$this->last_post     = (int) $wpdb->get_var( "SELECT MAX( ID ) FROM {$wpdb->posts}" );
		$this->collection_id = self::create_collection( 'Agenda' );
		$this->when          = self::create_property( $this->collection_id, 'When', 'datetime' );
		$this->day           = self::create_property( $this->collection_id, 'Day', 'date' );
	}

	protected function tearDown(): void {
		global $wpdb;

		foreach ( $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE ID > %d", $this->last_post ) ) as $post_id ) {
			wp_delete_post( (int) $post_id, true );
		}
		delete_option( DesktopTimeZone::OPTION );
		delete_transient( 'cortext_desktop_time_zone_failed' );
		update_option( 'timezone_string', '' );
		update_option( 'gmt_offset', 0 );
		$wpdb->query( 'DROP TABLE IF EXISTS ' . DesktopTimeZone::backup_table() );
		parent::tearDown();
	}

	/**
	 * What was saved with the site on UTC, and what it becomes in Madrid.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function values(): array {
		return array(
			'winter'                   => array( '2027-01-15T10:00:00+00:00', '2027-01-15T09:00:00+00:00' ),
			'summer'                   => array( '2026-07-15T10:00:00+00:00', '2026-07-15T08:00:00+00:00' ),
			'range across the seasons' => array( '2026-07-31T22:00:00+00:00/2026-11-02T08:15:00+00:00', '2026-07-31T20:00:00+00:00/2026-11-02T07:15:00+00:00' ),
			'just after midnight'      => array( '2026-12-29T00:30:00+00:00', '2026-12-28T23:30:00+00:00' ),
			'hour the clocks skip'     => array( '2027-03-28T02:30:00+00:00', '2027-03-28T01:30:00+00:00' ),
			'day'                      => array( '2026-12-29', '2026-12-29' ),
			'days'                     => array( '2026-12-29/2026-12-31', '2026-12-29/2026-12-31' ),
			'on the site clock'        => array( '2026-12-29T10:00', '2026-12-29T10:00' ),
			'text'                     => array( 'next week', 'next week' ),
		);
	}

	/**
	 * @dataProvider values
	 *
	 * @param string $saved    Value saved with the site on UTC.
	 * @param string $expected What it becomes.
	 */
	public function test_saved_times_show_the_same_hour( string $saved, string $expected ): void {
		$this->assertSame( $expected, DesktopTimeZone::same_hour( $saved, new DateTimeZone( self::ZONE ) ) );
	}

	public function test_an_hour_that_happens_twice_shows_the_same(): void {
		$zone = new DateTimeZone( self::ZONE );
		$time = DesktopTimeZone::same_hour( '2026-10-25T02:30:00+00:00', $zone );

		$this->assertSame( '2026-10-25 02:30', ( new DateTimeImmutable( $time ) )->setTimezone( $zone )->format( 'Y-m-d H:i' ) );
	}

	public function test_converts_documents_revisions_and_trash_and_keeps_days(): void {
		$row_id      = $this->row( '2026-07-15T10:00', '2026-07-15' );
		$revision_id = (int) _wp_put_post_revision( get_post( $row_id ) );
		$trashed_id  = $this->row( '2027-01-15T10:00', '2027-01-15' );
		wp_trash_post( $trashed_id );
		$old = self::stored_values( $this->when );

		$this->assertTrue( ( new DesktopTimeZone() )->apply( self::ZONE ) );

		$this->assertSame( self::ZONE, wp_timezone_string() );
		$this->assertSame( self::ZONE, get_option( DesktopTimeZone::OPTION ) );
		$values = self::stored_values( $this->when );
		$this->assertSame( array( '2026-07-15T08:00:00+00:00' ), $values[ $row_id ] );
		$this->assertSame( array( '2026-07-15T08:00:00+00:00' ), $values[ $revision_id ] );
		$this->assertSame( array( '2027-01-15T09:00:00+00:00' ), $values[ $trashed_id ] );
		$this->assertSame( array( '2026-07-15' ), self::stored_values( $this->day )[ $row_id ] );

		global $wpdb;
		$backup = $wpdb->get_results( 'SELECT * FROM ' . DesktopTimeZone::backup_table() . ' ORDER BY post_id' );
		$this->assertSame( array_merge( ...array_values( $old ) ), array_column( $backup, 'old_value' ) );
		$this->assertSame( array_merge( ...array_values( $values ) ), array_column( $backup, 'new_value' ) );
	}

	public function test_filters_and_formulas_follow_the_new_clock(): void {
		$hour   = self::create_property( $this->collection_id, 'Hour', 'formula', array( 'expression' => 'hour(prop("When"))' ) );
		$row_id = $this->row( '2026-12-29T23:30', '2026-12-29' );
		$other  = $this->row( '2026-12-30T00:30', '2026-12-30' );
		Materializer::recompute_collection( $this->collection_id );

		( new DesktopTimeZone() )->apply( self::ZONE );

		$this->assertSame( '23', get_post_meta( $row_id, "field-{$hour}", true ) );
		$this->assertSame( '0', get_post_meta( $other, "field-{$hour}", true ) );
		$response = self::request(
			'GET',
			'/cortext/v1/rows',
			array(
				'trait'   => $this->collection_id,
				'filters' => array(
					array(
						'field'    => "field-{$this->when}",
						'operator' => 'on',
						'value'    => '2026-12-29',
					),
				),
			)
		);
		$this->assertSame( array( $row_id ), array_column( $response->get_data()['rows'] ?? array(), 'id' ), (string) wp_json_encode( $response->get_data() ) );
	}

	public function test_filters_of_saved_views_keep_the_hour_and_the_day(): void {
		global $wpdb;

		$view  = static fn( string $before, string $night, string $title ): array => array(
			'filters' => array(
				array(
					'field'    => 'field-1',
					'operator' => 'before',
					'value'    => $before,
				),
				array(
					'field'    => 'created_at',
					'operator' => 'between',
					'value'    => array( '2026-07-15', $night ),
				),
				array(
					'field'    => 'title',
					'operator' => 'contains',
					'value'    => $title,
				),
			),
		);
		$old   = $view( '2026-07-15T10:00:00.000Z', '2026-12-29T23:30:00.000Z', 'at 2026-07-15T10:00:00.000Z' );
		$new   = $view( '2026-07-15T08:00:00.000Z', '2026-12-29T22:30:00.000Z', 'at 2026-07-15T10:00:00.000Z' );
		$text  = '<!-- wp:paragraph --><p>Say "2026-07-15T10:00:00.000Z"</p><!-- /wp:paragraph -->';
		$block = static fn( array $view ): string => $text . serialize_block(
			array(
				'blockName'    => 'cortext/data-view',
				'attrs'        => array(
					'collectionId' => 1,
					'view'         => $view,
				),
				'innerContent' => array(),
			)
		);
		update_post_meta( $this->collection_id, ViewConfig::META_KEY, wp_slash( wp_json_encode( $old ) ) );
		$page_id = (int) wp_insert_post(
			wp_slash(
				array(
					'post_type'    => Document::POST_TYPE,
					'post_status'  => 'private',
					'post_content' => $block( $old ),
				)
			)
		);

		( new DesktopTimeZone() )->apply( self::ZONE );

		$this->assertSame( $new, json_decode( get_post_meta( $this->collection_id, ViewConfig::META_KEY, true ), true ) );
		$this->assertStringEndsWith( $block( $new ), get_post( $page_id )->post_content );
		$this->assertStringEndsWith( $block( $old ), (string) $wpdb->get_var( $wpdb->prepare( 'SELECT old_value FROM ' . DesktopTimeZone::backup_table() . " WHERE post_id = %d AND meta_key = 'post_content'", $page_id ) ) );
		$this->assertSame( wp_json_encode( $old ), $wpdb->get_var( $wpdb->prepare( 'SELECT old_value FROM ' . DesktopTimeZone::backup_table() . ' WHERE post_id = %d AND meta_key = %s', $this->collection_id, ViewConfig::META_KEY ) ) );
	}

	public function test_runs_once_and_ignores_a_later_time_zone(): void {
		$row_id    = $this->row( '2026-07-15T10:00', '2026-07-15' );
		$time_zone = new DesktopTimeZone();

		$this->assertTrue( $time_zone->apply( self::ZONE ) );
		$this->assertFalse( $time_zone->apply( self::ZONE ) );
		$this->assertFalse( $time_zone->apply( 'America/New_York' ) );

		$this->assertSame( self::ZONE, wp_timezone_string() );
		$this->assertSame( array( '2026-07-15T08:00:00+00:00' ), self::stored_values( $this->when )[ $row_id ] );
	}

	public function test_a_conversion_cut_short_leaves_everything_as_it_was(): void {
		$row_id = $this->row( '2026-07-15T10:00', '2026-07-15' );
		$before = array( self::stored_values( $this->when ), get_post( $row_id )->post_date );
		$stop   = static function (): void {
			throw new RuntimeException( 'Stopped halfway, on purpose' );
		};
		// By then the values and the dates are converted.
		add_filter( 'pre_update_option_timezone_string', $stop );
		$log = ini_set( 'error_log', '/dev/null' );

		$this->assertFalse( ( new DesktopTimeZone() )->apply( self::ZONE ) );

		remove_filter( 'pre_update_option_timezone_string', $stop );
		ini_set( 'error_log', (string) $log );
		$this->assertSame( $before, array( self::stored_values( $this->when ), get_post( $row_id )->post_date ) );
		$this->assertSame( '+00:00', wp_timezone_string() );
		$this->assertFalse( get_option( DesktopTimeZone::OPTION ) );

		// Not on every request, and then from the beginning.
		$this->assertFalse( ( new DesktopTimeZone() )->apply( self::ZONE ) );
		delete_transient( 'cortext_desktop_time_zone_failed' );
		$this->assertTrue( ( new DesktopTimeZone() )->apply( self::ZONE ) );
		$this->assertSame( array( '2026-07-15T08:00:00+00:00' ), self::stored_values( $this->when )[ $row_id ] );
	}

	public function test_undoes_everything_when_the_time_zone_is_not_saved(): void {
		$row_id = $this->row( '2026-07-15T10:00', '2026-07-15' );
		$before = self::stored_values( $this->when );
		$ignore = static fn( string $value, string $old_value ): string => $old_value;
		add_filter( 'pre_update_option_timezone_string', $ignore, 10, 2 );
		$log = ini_set( 'error_log', '/dev/null' );

		$this->assertFalse( ( new DesktopTimeZone() )->apply( self::ZONE ) );

		remove_filter( 'pre_update_option_timezone_string', $ignore );
		ini_set( 'error_log', (string) $log );
		$this->assertSame( $before, self::stored_values( $this->when ) );
		$this->assertFalse( get_option( DesktopTimeZone::OPTION ) );
	}

	public function test_does_not_finish_when_the_database_undid_the_start(): void {
		global $wpdb;

		$this->row( '2026-08-03T10:00', '2026-08-03' );
		$before = self::stored_values( $this->when );
		$undo   = static function ( $value, int $post_id, string $key ) use ( $wpdb ) {
			if ( 'default_value' === $key ) {
				$wpdb->query( 'ROLLBACK' );
			}
			return $value;
		};
		add_filter( 'get_post_metadata', $undo, 10, 3 );
		$log = ini_set( 'error_log', '/dev/null' );

		$this->assertFalse( ( new DesktopTimeZone() )->apply( self::ZONE ) );

		remove_filter( 'get_post_metadata', $undo );
		ini_set( 'error_log', (string) $log );
		$this->assertSame( $before, self::stored_values( $this->when ) );
		$this->assertFalse( get_option( DesktopTimeZone::OPTION ) );
		$this->assertSame( '', get_option( 'timezone_string' ) );
	}

	public function test_times_filled_in_with_today_keep_their_moment(): void {
		update_post_meta( $this->when, 'default_value', '{"mode":"today"}' );
		$filled = $this->created_by_default();
		self::edit( $filled, array( 'title' => 'Renamed' ) );
		$changed = $this->created_by_default();
		self::edit( $changed, array( 'meta' => array( "field-{$this->when}" => '2026-08-05T10:00:00+00:00' ) ) );
		// Typed on the clock, a minute from when the document was created.
		$close = $this->created_by_default();
		$typed = gmdate( DATE_RFC3339, (int) get_post_timestamp( $close ) + MINUTE_IN_SECONDS );
		self::edit( $close, array( 'meta' => array( "field-{$this->when}" => $typed ) ) );
		$before = self::stored_values( $this->when );

		( new DesktopTimeZone() )->apply( self::ZONE );

		$after = self::stored_values( $this->when );
		$this->assertSame( $before[ $filled ], $after[ $filled ] );
		$revisions = wp_get_post_revisions( $filled, array( 'fields' => 'ids' ) );
		$this->assertNotEmpty( $revisions );
		foreach ( $revisions as $revision_id ) {
			$this->assertSame( $before[ $revision_id ] ?? null, $after[ $revision_id ] ?? null );
		}
		$this->assertSame( array( '2026-08-05T08:00:00+00:00' ), $after[ $changed ] );
		$this->assertSame( array( DesktopTimeZone::same_hour( $typed, new DateTimeZone( self::ZONE ) ) ), $after[ $close ] );
	}

	/**
	 * What a default left, seen from the document it was copied to or without
	 * the default: it can't be told from a typed time, so its hour stays.
	 */
	public function test_times_that_may_have_been_typed_keep_their_hour(): void {
		$zone = new DateTimeZone( self::ZONE );
		$when = '2026-08-05T10:20:30+00:00';
		// The same seconds, but the property has no default.
		$without = $this->row( $when, '2026-08-05' );
		self::set_created( $without, '2026-08-05 10:20:30' );
		$other = self::create_property( $this->collection_id, 'Added', 'datetime' );
		update_post_meta( $other, 'default_value', '{"mode":"today"}' );
		Document::register_meta_of_field( $other );
		$original = self::create_row( $this->collection_id, 'Original', array( $other => $when ) );
		self::set_created( $original, '2026-08-05 10:20:29' );
		$copy = self::request( 'POST', "/cortext/v1/documents/{$original}/duplicate" )->get_data();
		// Written before the document existed, so it isn't its default.
		$earlier = self::create_row( $this->collection_id, 'Earlier', array( $other => $when ) );
		self::set_created( $earlier, '2026-08-05 10:20:31' );

		( new DesktopTimeZone() )->apply( self::ZONE );

		$typed = array( DesktopTimeZone::same_hour( $when, $zone ) );
		$added = self::stored_values( $other );
		$this->assertSame( $typed, self::stored_values( $this->when )[ $without ] );
		$this->assertSame( array( $when ), $added[ $original ] );
		$this->assertSame( $typed, $added[ $copy['id'] ] );
		$this->assertSame( $typed, $added[ $earlier ] );
	}

	public function test_a_default_of_today_leaves_imported_documents_alone(): void {
		update_post_meta( $this->when, 'default_value', '{"mode":"today"}' );
		$time = $this->imported( '2026-08-03T10:00:00+02:00' );
		$day  = $this->imported( '2026-08-04' );
		// Notion's creation date, which can be the same midnight.
		self::set_created( $day, '2026-08-04 00:00:00' );

		( new DesktopTimeZone() )->apply( self::ZONE );

		$values = self::stored_values( $this->when );
		$this->assertSame( array( '2026-08-03T08:00:00+00:00' ), $values[ $time ] );
		$this->assertSame( array( '2026-08-03T22:00:00+00:00' ), $values[ $day ] );
	}

	/**
	 * West of UTC the days go the other way. A time at midnight in UTC looks
	 * just like a day, so it stays on the hour it shows.
	 */
	public function test_new_york(): void {
		$typed   = $this->row( '2026-08-03T22:00', '2026-08-03' );
		$noon    = $this->imported( '2026-08-03T12:00:00-04:00' );
		$day     = $this->imported( '2026-08-03' );
		$evening = $this->imported( '2026-08-03T20:00:00-04:00' );
		self::set_created( $typed, '2026-08-04 01:30:00' );

		( new DesktopTimeZone() )->apply( 'America/New_York' );

		$shown = array_map(
			static fn( array $values ): string => ( new DateTimeImmutable( $values[0] ) )->setTimezone( wp_timezone() )->format( 'Y-m-d H:i' ),
			self::stored_values( $this->when )
		);
		$this->assertSame( '2026-08-03 22:00', $shown[ $typed ] );
		$this->assertSame( '2026-08-03 12:00', $shown[ $noon ] );
		$this->assertSame( '2026-08-03 00:00', $shown[ $day ] );
		$this->assertSame( '2026-08-04 00:00', $shown[ $evening ] );
		$this->assertSame( '2026-08-03 21:30:00', get_post( $typed )->post_date );
	}

	public function test_imported_times_keep_their_moment_until_someone_changes_them(): void {
		$untouched = $this->imported( '2027-02-03T10:00:00+01:00' );
		$day       = $this->imported( '2026-11-03' );
		$renamed   = $this->imported( '2026-08-03T10:00:00+02:00' );
		$changed   = $this->imported( '2026-08-04T10:00:00+02:00' );
		self::edit( $renamed, array( 'title' => 'Renamed' ) );
		self::edit( $changed, array( 'meta' => array( "field-{$this->when}" => '2026-08-05T10:00:00+00:00' ) ) );

		( new DesktopTimeZone() )->apply( self::ZONE );

		$values = self::stored_values( $this->when );
		$this->assertSame( array( '2027-02-03T09:00:00+00:00' ), $values[ $untouched ] );
		$this->assertSame( array( '2026-08-03T08:00:00+00:00' ), $values[ $renamed ] );
		$this->assertSame( array( '2026-08-05T08:00:00+00:00' ), $values[ $changed ] );
		$shown = ( new DateTimeImmutable( $values[ $day ][0] ) )->setTimezone( wp_timezone() );
		$this->assertSame( '2026-11-03 00:00', $shown->format( 'Y-m-d H:i' ) );
	}

	public function test_created_dates_keep_their_moment(): void {
		$dates = array();
		foreach ( array( '2026-06-30 23:30:00', '2026-12-31 23:30:00' ) as $gmt ) {
			$dates[ $gmt ] = wp_insert_post(
				array(
					'post_type'     => Document::POST_TYPE,
					'post_status'   => 'private',
					'post_title'    => $gmt,
					'post_date'     => $gmt,
					'post_date_gmt' => $gmt,
				)
			);
		}

		( new DesktopTimeZone() )->apply( self::ZONE );

		foreach ( $dates as $gmt => $post_id ) {
			$post = get_post( $post_id );
			$this->assertSame( $gmt, $post->post_date_gmt );
			$this->assertSame( get_date_from_gmt( $gmt ), $post->post_date );
		}
	}

	public function test_leaves_a_time_zone_someone_chose(): void {
		$row_id = $this->row( '2026-07-15T10:00', '2026-07-15' );
		update_option( 'timezone_string', 'America/New_York' );
		$before = self::stored_values( $this->when );

		$this->assertFalse( ( new DesktopTimeZone() )->apply( self::ZONE ) );
		// Even if they go back to UTC later.
		update_option( 'timezone_string', '' );
		$this->assertFalse( ( new DesktopTimeZone() )->apply( self::ZONE ) );

		$this->assertSame( $before, self::stored_values( $this->when ) );
	}

	public function test_an_unknown_time_zone_does_nothing(): void {
		$this->assertFalse( ( new DesktopTimeZone() )->apply( 'Mars/Olympus_Mons' ) );
		$this->assertFalse( get_option( DesktopTimeZone::OPTION ) );
	}

	public function test_only_the_desktop_app_does_it(): void {
		define( 'CORTEXT_DESKTOP_TIME_ZONE', self::ZONE );

		( new DesktopTimeZone() )->run();

		$this->assertSame( '+00:00', wp_timezone_string() );
	}

	private function row( string $when, string $day ): int {
		// Registered as each request does, so values are saved in UTC.
		Document::register_meta_of_field( $this->when );
		return self::create_row(
			$this->collection_id,
			$when,
			array(
				$this->when => $when,
				$this->day  => $day,
			)
		);
	}

	/** A new document whose only time comes from the default. */
	private function created_by_default(): int {
		Document::register_meta_of_field( $this->when );
		$response = self::request(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'         => 'By default',
				'status'        => 'private',
				'cortext_trait' => $this->collection_id,
			)
		);
		self::assertFalse( $response->is_error(), (string) wp_json_encode( $response->get_data() ) );
		return (int) $response->get_data()['id'];
	}

	private static function set_created( int $row_id, string $gmt ): void {
		global $wpdb;

		$wpdb->update(
			$wpdb->posts,
			array(
				'post_date'     => $gmt,
				'post_date_gmt' => $gmt,
			),
			array( 'ID' => $row_id )
		);
		clean_post_cache( $row_id );
	}

	private static function edit( int $row_id, array $changes ): void {
		$response = self::request( 'PUT', "/wp/v2/crtxt_documents/{$row_id}", $changes );
		self::assertFalse( $response->is_error(), (string) wp_json_encode( $response->get_data() ) );
	}

	/**
	 * A document as an import from Notion leaves it.
	 *
	 * @param string $when Time Notion had, with its offset, or a day.
	 */
	private function imported( string $when ): int {
		global $wpdb;

		$row_id = $this->row( $when, '2026-11-03' );
		update_post_meta( $row_id, '_cortext_source_edited_time', '2026-09-02T08:00:00.000Z' );
		$edited = '2026-09-02 08:00:00';
		$wpdb->update(
			$wpdb->posts,
			array(
				'post_modified'     => $edited,
				'post_modified_gmt' => $edited,
			),
			array( 'ID' => $row_id )
		);
		clean_post_cache( $row_id );
		return $row_id;
	}
}
