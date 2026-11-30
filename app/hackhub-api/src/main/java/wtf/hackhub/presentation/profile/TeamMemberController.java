package wtf.hackhub.presentation.profile;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import wtf.hackhub.application.profile.SearchTeamMembersUseCase;

import java.util.List;

/**
 * Team 提名表单搜索 Core Team Member 的 HTTP 入口。
 */
@RestController
@RequestMapping("/api/v1/team-members")
public class TeamMemberController {
	private final SearchTeamMembersUseCase search;

	public TeamMemberController(SearchTeamMembersUseCase search) {
		this.search = search;
	}

	/**
	 * 按中英文姓名查找核心成员候选人。
	 *
	 * @param q 来自表单的搜索关键词
	 * @return 匹配的员工候选列表
	 */
	@GetMapping("/search")
	public List<SearchTeamMembersUseCase.Match> search(@RequestParam(defaultValue = "") String q) {
		return search.execute(q);
	}
}
