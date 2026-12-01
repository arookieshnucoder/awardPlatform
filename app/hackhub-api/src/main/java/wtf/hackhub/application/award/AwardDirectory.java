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
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class AwardDirectory {
	private static final String DIRECTORY = """
			SELECT e.id, e.slug, e.entry_type, e.owner_profile_id, e.featured_order,
				e.current_version, e.published_at, v.definition, f.profile_id IS NOT NULL AS followed,
				coalesce(m.is_admin, false) AS delegated_admin
			FROM award_events e
			JOIN award_event_versions v ON v.event_id = e.id AND v.version = e.current_version
			LEFT JOIN award_follows f ON f.event_id = e.id AND f.profile_id = ?
			LEFT JOIN award_event_members m ON m.event_id = e.id AND m.profile_id = ?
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
			String coverUrl, String backgroundUrl) {
	}

	private record Row(UUID id, String slug, String entryType, UUID owner, Integer featuredOrder, int version,
			OffsetDateTime publishedAt, AwardDefinition definition, boolean followed, boolean delegatedAdmin) {
		boolean published() { return publishedAt != null; }
		boolean canManage(UUID user) {
			return "configured".equals(entryType) && (user.equals(owner) || delegatedAdmin);
		}
	}

	public List<Event> list(UUID user, String view) {
		var caller = caller(user);
		var rows = switch (view) {
			case "all" -> db.query(DIRECTORY + " WHERE e.published_at IS NOT NULL ORDER BY e.featured_order NULLS LAST, e.created_at DESC, e.id",
					this::map, user, user);
			case "following" -> db.query(DIRECTORY + " WHERE e.published_at IS NOT NULL AND f.profile_id IS NOT NULL ORDER BY e.created_at DESC, e.id",
					this::map, user, user);
			case "organized" -> {
				yield db.query(DIRECTORY + " WHERE e.entry_type = 'configured' AND (m.is_admin OR e.owner_profile_id = ?) ORDER BY e.created_at DESC, e.id",
						this::map, user, user, user);
			}
			default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown directory view.");
		};
		return rows.stream().map(row -> event(row, caller)).toList();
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
		return event(row, caller, includeImages);
	}

	@Transactional
	public Event create(UUID user, String slug, AwardDefinition definition) {
		caller(user);
		definition.validate();
		definition.validateTrackDescriptions(List.of());
		var id = UUID.randomUUID();
		if (definition.coverImageId() != null || definition.backgroundImageId() != null) {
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
		db.update("UPDATE award_events SET published_at = now() WHERE id = ?", row.id());
		return get(user, slug);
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
		if (!"cover".equals(purpose) && !"background".equals(purpose)) {
			throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose cover or background.");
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
		return db.query(DIRECTORY + " WHERE e.slug = ?", this::map, user, user, slug)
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
		return event(row, caller, true);
	}

	private Event event(Row row, UUID caller, boolean includeImages) {
		return new Event(row.id(), row.slug(), row.entryType(), row.featuredOrder(), row.version(), row.published(),
				row.followed(), row.canManage(caller), row.definition(), includeImages ? imageUrl(row.id(), row.definition().coverImageId(), "cover") : null,
				includeImages ? imageUrl(row.id(), row.definition().backgroundImageId(), "background") : null);
	}

	private void checkImages(UUID event, AwardDefinition definition) {
		imageKey(event, definition.coverImageId(), "cover");
		imageKey(event, definition.backgroundImageId(), "background");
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
