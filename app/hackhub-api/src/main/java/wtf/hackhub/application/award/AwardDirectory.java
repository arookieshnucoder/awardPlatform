package wtf.hackhub.application.award;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.tika.Tika;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.application.storage.StoragePort;

import java.io.IOException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class AwardDirectory {
	private static final int PAGE_SIZE = 12;
	private static final String DIRECTORY_COLUMNS = """
			SELECT e.id, e.slug, e.entry_type, e.owner_profile_id, e.featured_order,
				e.current_version, e.published_at, v.definition, f.profile_id IS NOT NULL AS followed,
				coalesce(m.is_admin, false) AS delegated_admin
			""";
	private static final String DIRECTORY_FROM = """
			FROM award_events e
			JOIN award_event_versions v ON v.event_id = e.id AND v.version = e.current_version
			LEFT JOIN award_follows f ON f.event_id = e.id AND f.profile_id = ?
			LEFT JOIN award_event_members m ON m.event_id = e.id AND m.profile_id = ?
			""";
	private static final String DIRECTORY = DIRECTORY_COLUMNS + DIRECTORY_FROM;
	private static final String WINDOWS = "jsonb_each(coalesce(nullif(v.definition->'windows', 'null'::jsonb), '{}'::jsonb))";
	private static final String FEATURED_ORDER = "e.featured_order NULLS LAST, e.created_at DESC, e.id";
	private static final String SCHEDULE = """
			CROSS JOIN LATERAL (
				SELECT min((stage.value->>'opensAt')::timestamptz) AS starts_at,
					max((stage.value->>'closesAt')::timestamptz) AS ends_at
				FROM %s AS stage
			) schedule
			""".formatted(WINDOWS);
	// Match the existing legacy card's status at the BD voting cutoff.
	private static final String ACTIVITY_STATUS = """
			CASE WHEN e.published_at IS NULL THEN 'draft'
				WHEN e.entry_type = 'legacy' THEN
					CASE WHEN now() < timestamptz '2026-12-12 00:00:00+08' THEN 'open' ELSE 'closed' END
				WHEN schedule.starts_at IS NULL OR now() < schedule.starts_at THEN 'upcoming'
				WHEN now() < schedule.ends_at THEN 'open'
				ELSE 'closed' END
			""";
	private static final String SEARCH = """
			 AND position(lower(?) in lower(concat_ws(' ', v.definition#>>'{title,en}', v.definition#>>'{title,zh}',
				v.definition->>'organizer', (SELECT string_agg(concat_ws(' ', t.value#>>'{name,en}', t.value#>>'{name,zh}'), ' ')
					FROM jsonb_array_elements(v.definition->'tracks') AS t)))) > 0
			""";
	private static final Map<String, String> IMAGE_EXTENSIONS = Map.of(
			"image/jpeg", ".jpg", "image/png", ".png", "image/webp", ".webp");
	private final JdbcTemplate db;
	private final ObjectMapper json;
	private final StoragePort storage;
	private final String bucket;
	private final Tika detector = new Tika();

	public AwardDirectory(JdbcTemplate db, ObjectMapper json, StoragePort storage,
			@Value("${app.minio.buckets.hackathon-assets:hackhub-hackathon-assets}") String bucket) {
		this.db = db;
		this.json = json;
		this.storage = storage;
		this.bucket = bucket;
	}

	public record Event(UUID id, String slug, String entryType, Integer featuredOrder, int version,
			boolean published, boolean followed, boolean canManage, AwardDefinition definition,
			String coverUrl, String backgroundUrl, List<String> prizeImageUrls, boolean owner) {
	}
	public record Page(List<Event> content, int page, int pageSize, long total) {}
	public record Highlights(List<Event> featured, List<Event> upcoming) {}

	private record Row(UUID id, String slug, String entryType, UUID owner, Integer featuredOrder, int version,
			OffsetDateTime publishedAt, AwardDefinition definition, boolean followed, boolean delegatedAdmin) {
		boolean published() { return publishedAt != null; }
		boolean canManage(UUID user) {
			return "configured".equals(entryType) && (user.equals(owner) || delegatedAdmin);
		}
	}

	public List<Event> list(UUID user, String view) {
		return page(user, view, 0, "all", "").content();
	}

	@Transactional(readOnly = true)
	public Page page(UUID user, String view, int page, String status, String search) {
		var caller = caller(user);
		if (page < 0 || search.length() > 320 || !List.of("all", "open", "upcoming", "closed", "draft").contains(status)) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid award directory filters.");
		}
		String visibility = switch (view) {
			case "all" -> "e.published_at IS NOT NULL";
			case "following" -> "e.published_at IS NOT NULL AND f.profile_id IS NOT NULL";
			case "organized" -> "e.entry_type = 'configured' AND (m.is_admin OR e.owner_profile_id = ?)";
			default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown directory view.");
		};
		var args = new ArrayList<Object>(List.of(caller, caller));
		if (view.equals("organized")) args.add(caller);
		var query = search.strip();
		if (!query.isEmpty()) args.add(query);
		String filters = " WHERE NOT e.deleted AND " + visibility + (query.isEmpty() ? "" : SEARCH);
		String selection = "WITH visible_events AS (" + DIRECTORY_COLUMNS + ", e.created_at, " + ACTIVITY_STATUS
				+ " AS activity_status " + DIRECTORY_FROM + SCHEDULE + filters + ") ";
		String matches = " FROM visible_events e";
		if (!status.equals("all")) {
			matches += " WHERE activity_status = ?";
			args.add(status);
		}
		String count = status.equals("all") ? "SELECT count(*) " + DIRECTORY_FROM + filters : selection + "SELECT count(*)" + matches;
		long total = db.queryForObject(count, Long.class, args.toArray());
		String order = view.equals("all") ? "(activity_status = 'open') DESC, " + FEATURED_ORDER : "created_at DESC, id";
		args.add(PAGE_SIZE);
		args.add((long) page * PAGE_SIZE);
		var content = db.query(selection + "SELECT *" + matches + " ORDER BY " + order + " LIMIT ? OFFSET ?", this::map, args.toArray())
				.stream().map(row -> event(row, caller)).toList();
		return new Page(content, page, PAGE_SIZE, total);
	}

	@Transactional(readOnly = true)
	public Highlights highlights(UUID user) {
		var caller = caller(user);
		var featured = db.query(DIRECTORY + " WHERE e.published_at IS NOT NULL ORDER BY " + FEATURED_ORDER + " LIMIT ?",
				this::map, caller, caller, PAGE_SIZE).stream().map(row -> event(row, caller)).toList();
		// At most three configured events can contribute to the next three milestones.
		var upcoming = db.query(DIRECTORY + """
				JOIN LATERAL (
					SELECT min(mark.at) AS next_at FROM %s AS stage
					CROSS JOIN LATERAL (VALUES ((stage.value->>'opensAt')::timestamptz),
						((stage.value->>'closesAt')::timestamptz)) AS mark(at)
					WHERE mark.at >= now()
				) agenda ON agenda.next_at IS NOT NULL
				WHERE e.published_at IS NOT NULL AND e.entry_type = 'configured'
				ORDER BY agenda.next_at, %s LIMIT 3
				""".formatted(WINDOWS, FEATURED_ORDER), this::map, caller, caller)
				.stream().map(row -> event(row, caller, false, false)).toList();
		return new Highlights(featured, upcoming);
	}

	public Event get(UUID user, String slug) {
		return get(user, slug, true);
	}

	Event get(UUID user, String slug, boolean includeImages) {
		var caller = caller(user);
		var row = find(user, slug);
		if (!row.published() && !row.canManage(caller)) {
			throw new ResponseStatusException(HttpStatus.NOT_FOUND);
		}
		return event(row, caller, includeImages, includeImages);
	}

	public boolean canCreate(UUID user) {
		return Boolean.TRUE.equals(db.queryForObject(AwardWorkflowAccess.VERIFIED + """
				SELECT EXISTS (
				    SELECT 1 FROM verified v WHERE v.profile_id = ? AND
				        CASE WHEN EXISTS (SELECT 1 FROM award_event_creators c WHERE c.nt = lower(v.nt)) THEN true
				             ELSE EXISTS (SELECT 1 FROM award_event_creators c WHERE c.email = v.email) END
				)
				""", Boolean.class, user));
	}

	@Transactional
	public Event create(UUID user, String slug, AwardDefinition definition) {
		if (!canCreate(user)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Activity creation access is required.");
		definition.validate();
		definition.validateTrackDescriptions(List.of());
		var id = UUID.randomUUID();
		if (definition.coverImageId() != null || definition.backgroundImageId() != null || !definition.prizeImageIds().isEmpty()) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Save the draft before adding images.");
		}
		try {
			db.update("INSERT INTO award_events(id, slug, entry_type, owner_profile_id, current_version) VALUES (?, ?, 'configured', ?, 1)",
					id, slug, user);
		} catch (DuplicateKeyException duplicate) {
			throw new ResponseStatusException(HttpStatus.CONFLICT, "That activity URL is already in use.");
		}
		insertVersion(id, 1, definition, user);
		return get(user, slug);
	}

	@Transactional
	public Event save(UUID user, String slug, int expected, AwardDefinition definition) {
		var row = editable(user, slug);
		checkVersion(row, expected);
		if (row.definition().usesSeparateVotingRoster() != definition.usesSeparateVotingRoster())
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The roster model is set when the activity is created.");
		if ((row.definition().showVoteTotals() == null) != (definition.showVoteTotals() == null))
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Vote total visibility is available only for new activities.");
		definition.validate();
		definition.validateTrackDescriptions(row.definition().tracks());
		checkImages(row.id(), definition);
		insertVersion(row.id(), expected + 1, definition, user);
		db.update("UPDATE award_events SET current_version = ? WHERE id = ?", expected + 1, row.id());
		return get(user, slug);
	}

	@Transactional
	public Event publish(UUID user, String slug, int expected) {
		var row = editable(user, slug);
		checkVersion(row, expected);
		row.definition().requireEventWideScoring();
		if (!row.definition().windows().containsKey("nomination")) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Set the nomination window before publishing.");
		}
		row.definition().requireVotingForPublication();
		db.update("UPDATE award_events SET published_at = now() WHERE id = ?", row.id());
		return get(user, slug);
	}

	@Transactional
	public void deleteDraft(UUID user, String slug, int expected) {
		var row = editable(user, slug);
		checkVersion(row, expected);
		db.update("UPDATE award_events SET deleted = true, deleteby = (SELECT email FROM profiles WHERE id = ?) WHERE id = ?",
				user, row.id());
	}

	@Transactional
	public void follow(UUID user, String slug, boolean follow) {
		caller(user);
		var row = find(user, slug);
		if (!row.published()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
		if (follow) {
			db.update("INSERT INTO award_follows(profile_id, event_id) VALUES (?, ?) ON CONFLICT DO NOTHING", user, row.id());
		} else {
			db.update("DELETE FROM award_follows WHERE profile_id = ? AND event_id = ?", user, row.id());
		}
	}

	@Transactional
	public UUID upload(UUID user, String slug, String purpose, MultipartFile file) throws IOException {
		var row = editable(user, slug);
		if (!"cover".equals(purpose) && !"background".equals(purpose) && !"prize".equals(purpose)) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose cover, background or prize.");
		}
		if (file.isEmpty() || file.getSize() > 10 * 1024 * 1024) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Images must be at most 10 MB.");
		}
		String mime;
		try (var input = file.getInputStream()) {
			mime = detector.detect(input);
		}
		var extension = IMAGE_EXTENSIONS.get(mime);
		if (extension == null) {
			throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Use a JPEG, PNG or WebP image.");
		}
		var id = UUID.randomUUID();
		String key = "award-events/" + row.id() + "/" + purpose + "/" + id + extension;
		storage.ensureBucketExists(bucket);
		try (var input = file.getInputStream()) {
			storage.upload(bucket, key, input, file.getSize(), mime);
		}
		try {
			db.update("INSERT INTO award_event_images(event_id, id, purpose, object_key) VALUES (?, ?, ?, ?)",
					row.id(), id, purpose, key);
		} catch (RuntimeException failure) {
			try {
				storage.delete(bucket, key);
			} catch (RuntimeException cleanupFailure) {
				failure.addSuppressed(cleanupFailure);
			}
			throw failure;
		}
		return id;
	}

	private UUID caller(UUID user) {
		return db.queryForList("SELECT id FROM profiles WHERE id = ?", UUID.class, user)
				.stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.FORBIDDEN));
	}

	private Row find(UUID user, String slug) {
		return db.query(DIRECTORY + " WHERE e.slug = ? AND NOT e.deleted", this::map, user, user, slug)
				.stream().findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
	}

	private Row editable(UUID user, String slug) {
		var caller = caller(user);
		// Lock the directory row before loading the joined revision under a fresh statement snapshot.
		db.queryForList("SELECT id FROM award_events WHERE slug = ? FOR UPDATE", UUID.class, slug);
		var row = find(user, slug);
		if (!row.canManage(caller)) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
		if (row.published()) throw new ResponseStatusException(HttpStatus.CONFLICT, "This overview is already published.");
		return row;
	}

	private void checkVersion(Row row, int expected) {
		if (row.version() != expected) {
			throw new ResponseStatusException(HttpStatus.CONFLICT, "This draft was updated. Reload it before saving.");
		}
	}

	private Row map(ResultSet rs, int index) throws SQLException {
		try {
			return new Row(rs.getObject("id", UUID.class), rs.getString("slug"), rs.getString("entry_type"),
					rs.getObject("owner_profile_id", UUID.class), rs.getObject("featured_order", Integer.class),
					rs.getInt("current_version"), rs.getObject("published_at", OffsetDateTime.class),
					json.readValue(rs.getString("definition"), AwardDefinition.class), rs.getBoolean("followed"), rs.getBoolean("delegated_admin"));
		} catch (JsonProcessingException e) {
			throw new IllegalStateException("Cannot read award configuration", e);
		}
	}

	private void insertVersion(UUID event, int version, AwardDefinition definition, UUID author) {
		try {
			db.update("INSERT INTO award_event_versions(event_id, version, definition, created_by) VALUES (?, ?, ?::jsonb, ?)",
					event, version, json.writeValueAsString(definition), author);
		} catch (JsonProcessingException e) {
			throw new IllegalStateException("Cannot save award configuration", e);
		}
	}

	private Event event(Row row, UUID caller) {
		return event(row, caller, true, false);
	}

	private Event event(Row row, UUID caller, boolean includeImages, boolean includePrizeImages) {
		var prizeUrls = includePrizeImages ? row.definition().prizeImageIds().stream()
				.map(id -> imageUrl(row.id(), id, "prize")).toList() : List.<String>of();
		return new Event(row.id(), row.slug(), row.entryType(), row.featuredOrder(), row.version(), row.published(),
				row.followed(), row.canManage(caller), row.definition(), includeImages ? imageUrl(row.id(), row.definition().coverImageId(), "cover") : null,
				includeImages ? imageUrl(row.id(), row.definition().backgroundImageId(), "background") : null, prizeUrls,
				caller.equals(row.owner()));
	}

	private void checkImages(UUID event, AwardDefinition definition) {
		imageKey(event, definition.coverImageId(), "cover");
		imageKey(event, definition.backgroundImageId(), "background");
		var prizeIds = definition.prizeImageIds();
		if (prizeIds.size() != new HashSet<>(prizeIds).size()) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose distinct prize images.");
		}
		prizeIds.forEach(id -> imageKey(event, id, "prize"));
	}

	private String imageKey(UUID event, UUID id, String purpose) {
		if (id == null) return null;
		return db.queryForList("SELECT object_key FROM award_event_images WHERE event_id = ? AND id = ? AND purpose = ?",
				String.class, event, id, purpose).stream().findFirst()
				.orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Image does not belong to this activity and purpose."));
	}

	private String imageUrl(UUID event, UUID id, String purpose) {
		var key = imageKey(event, id, purpose);
		return key == null ? null : storage.presignedDownloadUrl(bucket, key, 3600);
	}
}
