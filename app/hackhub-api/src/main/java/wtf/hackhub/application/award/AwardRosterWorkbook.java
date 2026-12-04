package wtf.hackhub.application.award;

import org.apache.poi.ss.usermodel.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import wtf.hackhub.application.idea.NominationApprovalDirectory;

import java.io.IOException;
import java.util.*;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.zip.ZipInputStream;

/** Parses the BD employee worksheet into identities belonging to a single event. */
final class AwardRosterWorkbook {
	record Person(String email, String name, String department, String head, boolean self, boolean employee, boolean hod,
			String personnelNumber, String nt) {
		String key() {
			if (nt != null) return "nt:" + nt;
			return email == null ? "person:" + personnelNumber : email;
		}
	}
	private record Employee(int row, String email, String name, String department, String head, String personnelNumber) {}
	private static final Pattern ADDRESS = Pattern.compile("[^\\s@]+@[^\\s@]+\\.[^\\s@]+");
	private static final int MIB = 1024 * 1024;

	static List<Person> read(MultipartFile file) {
		return read(file, AwardRosterWorkbook::people);
	}

	static <T> T read(MultipartFile file, Function<Sheet, T> parse) {
		if (file.isEmpty() || file.getSize() > 5L * MIB) throw invalid("Choose a nonempty XLSX file up to 5 MiB.");
		try {
			checkArchive(file);
			try (var stream = file.getInputStream(); var book = new XSSFWorkbook(stream)) {
				if (book.getNumberOfSheets() == 0) throw invalid("The workbook has no worksheets.");
				return parse.apply(book.getSheetAt(0));
			}
		} catch (ResponseStatusException error) {
			throw error;
		} catch (IOException | RuntimeException error) {
			throw invalid("Cannot read the XLSX workbook.");
		}
	}

	// Bound the total decompressed input before the library materializes the workbook in memory.
	private static void checkArchive(MultipartFile file) throws IOException {
		try (var zip = new ZipInputStream(file.getInputStream())) {
			byte[] buffer = new byte[8192];
			long size = 0;
			int entries = 0;
			while (zip.getNextEntry() != null) {
				if (++entries > 1000) throw invalid("The workbook has too many parts.");
				int count;
				while ((count = zip.read(buffer)) != -1) {
					size += count;
					if (size > 20L * MIB) throw invalid("The expanded workbook is too large.");
				}
			}
			if (entries == 0) throw invalid("Choose an XLSX workbook.");
		}
	}

	private static List<Person> people(Sheet sheet) {
		var header = sheet.getRow(0);
		if (header == null) throw invalid("Missing employee worksheet header.");
		Map<String,Integer> columns = new HashMap<>();
		var recognized = Set.of("Formatted Name", "Org Unit", "Nominating HoD", "Email", "Pers.No.",
				"Disc Manager Name", "Disp Manager NT");
		for (var cell : header) {
			if (cell.getCellType() != CellType.STRING) continue;
			String name = cell.getStringCellValue().strip();
			if (recognized.contains(name) && columns.put(name, cell.getColumnIndex()) != null)
				throw invalid("Duplicate worksheet column: " + name + ".");
		}
		if (columns.containsKey("Disc Manager Name") || columns.containsKey("Disp Manager NT"))
			return disciplinaryRoster(sheet, columns);
		var required = Set.of("Formatted Name", "Org Unit", "Nominating HoD", "Email");
		if (!columns.keySet().containsAll(required)) throw invalid("Expected columns: Formatted Name, Org Unit, Nominating HoD, Email.");
		Map<String,Employee> employees = new LinkedHashMap<>();
		Map<String,List<String>> names = new HashMap<>();
		var formatter = new DataFormatter(Locale.ROOT);
		Integer numberColumn = columns.get("Pers.No.");
		for (var row : sheet) {
			if (row.getRowNum() == 0) continue;
			int line = row.getRowNum() + 1;
			String name = value(row, columns.get("Formatted Name"));
			String department = value(row, columns.get("Org Unit"));
			String head = value(row, columns.get("Nominating HoD"));
			String email = value(row, columns.get("Email")).toLowerCase(Locale.ROOT);
			if (name.isEmpty() && department.isEmpty() && head.isEmpty() && email.isEmpty()) continue;
			String number = personnelNumber(row, numberColumn, formatter);
			if (employees.size() >= 10000) throw invalid("The workbook supports at most 10000 employees.");
			// Confirmed employee fallback from the BD directory.
			if (email.isEmpty() && name.equals("Ms. 陈培艺/CHEN Peiyi")) email = "cpy8sgh@bosch.com";
			if (name.isEmpty() || name.length() > 255 || department.length() > 255 || !validEmail(email))
				throw invalid("Row " + line + ": check the employee name, email and department.");
			email = NominationApprovalDirectory.verifiedAddressForRosterKey(email);
			if (employees.putIfAbsent(email, new Employee(line, email, name, department, head,
					number.isEmpty() || number.length() > 64 ? null : number)) != null)
				throw invalid("Row " + line + ": duplicate employee email.");
			names.computeIfAbsent(nameKey(name), ignored -> new ArrayList<>()).add(email);
		}
		if (employees.isEmpty()) throw invalid("The workbook contains no employees.");
		Map<String, String> assignments = new HashMap<>();
		Map<String, String> heads = new LinkedHashMap<>();
		for (var employee : employees.values()) {
			String value = employee.head();
			String email;
			if (value.equalsIgnoreCase("N/A")) email = employee.email();
			else if (validEmail(value)) email = value.toLowerCase(Locale.ROOT);
			else {
				var matches = names.getOrDefault(nameKey(value.equals("GAO Xiaohan") ? "Gao-Urhahn Xiaohan" : value), List.of());
				if (matches.size() == 1) email = matches.getFirst();
				else if (matches.isEmpty() && value.equals("Appukuttan Pillai Vinod")) email = "vio2kor@bosch.com";
				else throw invalid("Row " + employee.row() + ": cannot uniquely resolve the Nominating HoD. Use their email or a unique employee name.");
			}
			email = NominationApprovalDirectory.verifiedAddressForRosterKey(email);
			if (email.equals(employee.email()) && !value.equalsIgnoreCase("N/A")) throw invalid("Row " + employee.row() + ": self approval requires N/A.");
			assignments.put(employee.email(), email);
			heads.putIfAbsent(email, value);
		}
		List<Person> result = new ArrayList<>();
		for (var employee : employees.values()) {
			String head = assignments.get(employee.email());
			result.add(new Person(employee.email(), employee.name(), employee.department(), head,
					employee.email().equals(head), true, heads.containsKey(employee.email()), employee.personnelNumber(), null));
		}
		heads.forEach((address, name) -> {
			if (!employees.containsKey(address)) result.add(new Person(address, name, "", null, false, false, true, null, null));
		});
		return result;
	}

	private static List<Person> disciplinaryRoster(Sheet sheet, Map<String, Integer> columns) {
		if (!columns.keySet().containsAll(Set.of("Pers.No.", "Formatted Name", "Org Unit", "Email", "Disp Manager NT", "Disc Manager Name")))
			throw invalid("Expected columns: Pers.No., Formatted Name, Org Unit, Email, Disp Manager NT, Disc Manager Name.");
		var formatter = new DataFormatter(Locale.ROOT);
		var employees = new ArrayList<Person>();
		var managers = new LinkedHashMap<String, Person>();
		var numbers = new HashSet<String>();
		var emails = new HashSet<String>();
		for (var row : sheet) {
			if (row.getRowNum() == 0) continue;
			int line = row.getRowNum() + 1;
			String number = personnelNumber(row, columns.get("Pers.No."), formatter);
			String name = value(row, columns.get("Formatted Name"));
			String department = value(row, columns.get("Org Unit"));
			String email = value(row, columns.get("Email")).toLowerCase(Locale.ROOT);
			String nt = value(row, columns.get("Disp Manager NT")).toLowerCase(Locale.ROOT);
			String managerName = value(row, columns.get("Disc Manager Name"));
			if (number.isEmpty() && name.isEmpty() && department.isEmpty() && email.isEmpty() && nt.isEmpty() && managerName.isEmpty()) continue;
			if (employees.size() >= 10000) throw invalid("The workbook supports at most 10000 employees.");
			if (!number.matches("[A-Za-z0-9._-]{1,64}") || name.isEmpty() || name.length() > 255 || department.length() > 255
					|| (!email.isEmpty() && !validEmail(email)))
				throw invalid("Row " + line + ": check the employee number, name, email and department.");
			if (!numbers.add(number)) throw invalid("Row " + line + ": duplicate personnel number.");
			if (!email.isEmpty() && !emails.add(email)) throw invalid("Row " + line + ": duplicate employee email.");
			if (!nt.matches("[a-z0-9._-]{1,64}") || managerName.isEmpty() || managerName.length() > 255)
				throw invalid("Row " + line + ": check Disp Manager NT and Disc Manager Name.");
			var manager = new Person(null, managerName, "", null, false, false, true, null, nt);
			managers.putIfAbsent(nt, manager);
			employees.add(new Person(email.isEmpty() ? null : email, name, department, manager.key(), false, true, false, number, null));
		}
		if (employees.isEmpty()) throw invalid("The workbook contains no employees.");
		employees.addAll(managers.values());
		return employees;
	}

	private static String personnelNumber(Row row, Integer column, DataFormatter formatter) {
		var cell = column == null ? null : row.getCell(column);
		return cell != null && (cell.getCellType() == CellType.NUMERIC || cell.getCellType() == CellType.STRING)
				? formatter.formatCellValue(cell).strip() : "";
	}

	static String value(Row row, int index) {
		var cell = row.getCell(index);
		if (cell == null || cell.getCellType() == CellType.BLANK) return "";
		if (cell.getCellType() != CellType.STRING) throw invalid("Row " + (row.getRowNum() + 1) + ": roster values must be plain text.");
		return cell.getStringCellValue().strip();
	}

	private static String nameKey(String value) {
		return NominationApprovalDirectory.memberNameKey(value.substring(value.lastIndexOf('/') + 1));
	}

	static boolean validEmail(String value) {
		return value.length() <= 255 && ADDRESS.matcher(value).matches();
	}

	private static ResponseStatusException invalid(String message) {
		return new AwardRosterImport.InvalidRoster(HttpStatus.BAD_REQUEST, message);
	}
}
