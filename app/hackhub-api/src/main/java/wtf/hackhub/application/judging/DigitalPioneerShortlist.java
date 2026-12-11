package wtf.hackhub.application.judging;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.application.idea.SubmitIdeaUseCase;
import wtf.hackhub.domain.AwardTrack;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.infrastructure.persistence.hackathon.HackathonRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaRepository;

import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.UUID;

@Service
public class DigitalPioneerShortlist {
	private static final Set<String> POOLS = Set.of("Individual", "Customer Values", "Innovation Breakthrough", "Collaboration to Win");
	private final JdbcTemplate jdbc;
	private final IdeaRepository ideas;
	private final HackathonRepository hackathons;

	public DigitalPioneerShortlist(JdbcTemplate jdbc, IdeaRepository ideas, HackathonRepository hackathons) {
		this.jdbc = jdbc;
		this.ideas = ideas;
		this.hackathons = hackathons;
	}

	public record Pool(String pool, int places, List<UUID> nominationIds) {}

	private void requireDigitalPioneer(UUID award) {
		if (hackathons.findDigitalPioneerCampaignId().filter(award::equals).isEmpty())
			throw new ResponseStatusException(HttpStatus.NOT_FOUND);
	}

	public List<Pool> pools(UUID award) {
		requireDigitalPioneer(award);
		return jdbc.query("SELECT pool, places, nomination_ids FROM bd_scoring_shortlists WHERE hackathon_id = ?", (rs, row) ->
				new Pool(rs.getString(1), rs.getInt(2), List.of((UUID[]) rs.getArray(3).getArray())), award);
	}

	Set<UUID> qualifiedIds(UUID award) {
		return Set.copyOf(jdbc.queryForList("SELECT unnest(nomination_ids) FROM bd_scoring_shortlists WHERE hackathon_id = ?", UUID.class, award));
	}

	boolean contains(UUID award, UUID ideaId) {
		return Boolean.TRUE.equals(jdbc.queryForObject("""
				SELECT EXISTS (SELECT 1 FROM bd_scoring_shortlists WHERE hackathon_id = ? AND ? = ANY(nomination_ids))
				""", Boolean.class, award, ideaId));
	}

	@Transactional
	public Pool confirm(UUID award, String pool, int places) {
		requireDigitalPioneer(award);
		if (!POOLS.contains(pool) || places < 1)
			throw new IllegalArgumentException("Select a BD ranking pool and a positive number of places.");
		var selected = qualifiers(ideas.findAllByHackathonId(award), pool, places);
		if (selected.isEmpty())
			throw new IllegalArgumentException("There are no published nominations in this pool.");
		jdbc.update(connection -> {
			var statement = connection.prepareStatement("""
					INSERT INTO bd_scoring_shortlists(hackathon_id, pool, places, nomination_ids) VALUES (?, ?, ?, ?)
					ON CONFLICT (hackathon_id, pool) DO UPDATE SET places = excluded.places, nomination_ids = excluded.nomination_ids
					""");
			statement.setObject(1, award);
			statement.setString(2, pool);
			statement.setInt(3, places);
			statement.setArray(4, connection.createArrayOf("uuid", selected.toArray(UUID[]::new)));
			return statement;
		});
		return new Pool(pool, places, selected);
	}

	static List<UUID> qualifiers(List<Idea> ideas, String pool, int places) {
		var ranked = ideas.stream().filter(Idea::isApprovalPublished)
				.filter(idea -> !idea.isSuperseded() && idea.getStatus() != Idea.Status.DRAFT)
				.filter(idea -> pool.equals(SubmitIdeaUseCase.isTeamNomination(idea)
						? AwardTrack.normalize(idea.getCategory(), idea.getTags()) : "Individual"))
				.sorted(Comparator.comparingInt(Idea::getVotes).reversed().thenComparing(Idea::getId)).toList();
		if (ranked.isEmpty()) return List.of();
		int cutoff = ranked.get(Math.min(places, ranked.size()) - 1).getVotes();
		return ranked.stream().takeWhile(idea -> idea.getVotes() >= cutoff).map(Idea::getId).toList();
	}
}
